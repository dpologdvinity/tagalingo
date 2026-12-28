/** Install the shipped course in a populated database without replacing learner-facing records. */
import { Prisma, type Exercise, type PrismaClient, type VerbTable } from "@/generated/prisma/client";
import type { VerbTableData } from "@/lib/grammar/analyse";
import { verbDrillIssues } from "@/lib/grammar/drill-check";
import { readVerbFile, type VerbFileEntry } from "@/lib/grammar/verbs-file";
import type { CourseDefinition } from "./course";
import { loadApprovedVerbTables, unmarkedIrregulars } from "./grammar-persist";
import { canonicalJson, syncCourseStructure } from "./persist";
import { parseExercise, safeParseExercise, type ExerciseType } from "./schema";
import { checkShippedContent, exportFileSchema, readShippedExerciseFiles, type ExportFile } from "./shipped";

/**
 * Delete the stub-queue DRAFT exercises that a shipped release has superseded, and report how many went.
 * A draft is superseded when it predates its lesson's first approval (so a later Studio "Generate drafts"
 * or `content:generate --grammar-only` queue survives every deploy), was not requested by a person, and no
 * human has edited or reviewed it (no reviewer, review time or note) or learner answered it. Only lessons in
 * `lessonIds` are touched. APPROVED and REJECTED rows are never deleted. A GenerationRun left with no
 * exercises goes with its last draft. Idempotent.
 */
export async function deleteSupersededDrafts(tx: Prisma.TransactionClient, lessonIds: string[]) {
  const firstApproved = await tx.exercise.groupBy({
    by: ["lessonId"],
    where: { lessonId: { in: lessonIds }, status: "APPROVED", reviewedAt: { not: null } },
    _min: { reviewedAt: true },
  });
  const doomed = (
    await Promise.all(
      firstApproved.flatMap(({ lessonId, _min }) =>
        _min.reviewedAt
          ? [
              tx.exercise.findMany({
                where: {
                  lessonId,
                  createdAt: { lt: _min.reviewedAt },
                  status: "DRAFT",
                  source: "STUB",
                  reviewedById: null,
                  reviewedAt: null,
                  reviewNote: null,
                  answers: { none: {} },
                  OR: [{ generationRunId: null }, { generationRun: { requestedById: null } }],
                },
                select: { id: true, generationRunId: true },
              }),
            ]
          : [],
      ),
    )
  ).flat();
  if (!doomed.length) return 0;
  const { count } = await tx.exercise.deleteMany({ where: { id: { in: doomed.map(({ id }) => id) } } });
  const runIds = [...new Set(doomed.flatMap(({ generationRunId }) => (generationRunId ? [generationRunId] : [])))];
  if (runIds.length) await tx.generationRun.deleteMany({ where: { id: { in: runIds }, exercises: { none: {} } } });
  return count;
}

const newCounts = () => ({ added: 0, approvedDrafts: 0, kept: 0, conflicts: [] as string[] });
const verbKey = ({ root, affix }: Pick<VerbFileEntry, "root" | "affix">) => `${root}/${affix}`;
const exerciseKey = (type: ExerciseType, payload: unknown) => `${type}:${canonicalJson(payload)}`;
const reviewPriority = { DRAFT: 0, REJECTED: 1, APPROVED: 2 };

type ExistingVerb = Pick<VerbTable, "id" | "root" | "affix" | "en" | "forms" | "status" | "reviewNote">;
type ExistingExercise = Pick<Exercise, "id" | "type" | "payload" | "status" | "reviewNote" | "createdAt">;

export function planVerbTableLoad(entries: VerbFileEntry[], rows: ExistingVerb[]) {
  const counts = newCounts();
  const additions: VerbFileEntry[] = [];
  const approvals: { id: string; irregular: string[]; reviewNote: string | null }[] = [];
  const existing = new Map(rows.map((row) => [verbKey(row), row]));
  for (const entry of entries) {
    const key = verbKey(entry);
    const row = existing.get(key);
    if (!row) {
      additions.push(entry);
      counts.added++;
    } else if (
      row.status === "REJECTED" ||
      row.en !== entry.en ||
      canonicalJson(row.forms) !== canonicalJson(entry.forms)
    ) {
      counts.conflicts.push(`${key} (${row.status.toLowerCase()} table in the database)`);
    } else if (row.status === "APPROVED") {
      counts.kept++;
    } else {
      approvals.push({
        id: row.id,
        irregular: entry.irregular,
        reviewNote: row.reviewNote ?? (entry.reviewNote || null),
      });
      counts.approvedDrafts++;
    }
  }
  return { additions, approvals, counts };
}

export function planLessonLoad(
  skillSlug: string,
  exported: ExportFile["lessons"][number],
  rows: ExistingExercise[],
  tables: readonly VerbTableData[],
  legacyStartedAt?: Date,
) {
  const counts = newCounts();
  const additions: (Pick<Prisma.ExerciseCreateManyInput, "type" | "payload" | "source" | "reviewNote"> & {
    patterns: string[];
  })[] = [];
  const approvals: { id: string; reviewNote: string | null; patterns: string[] }[] = [];
  const existing = new Map<string, ExistingExercise>();
  for (const row of rows) {
    const key = exerciseKey(row.type, safeParseExercise(row.type, row.payload)?.payload ?? row.payload);
    const earlier = existing.get(key);
    if (!earlier || reviewPriority[row.status] > reviewPriority[earlier.status]) existing.set(key, row);
  }

  const seen = new Set<string>();
  for (const [index, entry] of exported.exercises.entries()) {
    const ex = parseExercise(entry.type, entry.payload);
    const key = exerciseKey(ex.type, ex.payload);
    const row = existing.get(key);
    if (seen.has(key) || row?.status === "APPROVED") {
      counts.kept++;
      continue;
    }
    seen.add(key);
    const location = `${skillSlug} lesson ${exported.order} exercise ${index + 1}`;
    if (row?.status === "REJECTED") {
      counts.conflicts.push(`${location} (rejected in the database)`);
      continue;
    }
    const [issue] = verbDrillIssues(ex, tables);
    if (issue) throw new Error(`${location}: ${issue}`);

    const reviewNote = row?.reviewNote ?? entry.reviewNote ?? null;
    // Legacy attempts infer the exercise set from creation times. A new row keeps an old draft
    // out of that set while publishing the release immediately for future attempts.
    if (row && (!legacyStartedAt || row.createdAt > legacyStartedAt)) {
      approvals.push({ id: row.id, reviewNote, patterns: entry.patterns });
      counts.approvedDrafts++;
    } else {
      additions.push({ ...ex, source: entry.source, reviewNote, patterns: entry.patterns });
      counts.added++;
    }
  }
  return { additions, approvals, counts };
}

async function mergeVerbTables(
  tx: Prisma.TransactionClient,
  courseId: string,
  entries: VerbFileEntry[],
  reviewedAt: Date,
) {
  const rows = await tx.verbTable.findMany({ where: { courseId } });
  const plan = planVerbTableLoad(entries, rows);
  const review = { status: "APPROVED" as const, reviewedAt };
  if (plan.additions.length) {
    await tx.verbTable.createMany({
      data: plan.additions.map((entry) => ({ ...entry, courseId, ...review, reviewNote: entry.reviewNote || null })),
    });
  }
  for (const { id, ...data } of plan.approvals) {
    await tx.verbTable.update({ where: { id }, data: { ...data, ...review } });
  }
  return plan.counts;
}

async function mergeExercises(tx: Prisma.TransactionClient, courseId: string, files: ExportFile[], reviewedAt: Date) {
  const counts = { ...newCounts(), supersededDrafts: 0 };
  const review = { status: "APPROVED" as const, reviewedAt };
  const tables = await loadApprovedVerbTables(tx, courseId, undefined, { skipInvalid: true });
  const patterns = await tx.grammarPattern.findMany({ where: { courseId }, select: { id: true, slug: true } });
  const patternIds = new Map(patterns.map(({ slug, id }) => [slug, id]));
  const tagLinks = (exerciseId: string, slugs: string[]) =>
    slugs.map((slug) => ({ exerciseId, patternId: patternIds.get(slug)! }));
  const lessons = await tx.lesson.findMany({
    where: { skill: { slug: { in: files.map((file) => file.skill) }, unit: { courseId } } },
    include: {
      skill: { select: { slug: true } },
      exercises: { orderBy: [{ order: "asc" }, { id: "asc" }] },
      attempts: {
        where: { status: "IN_PROGRESS", exerciseIds: { isEmpty: true } },
        orderBy: { startedAt: "desc" },
        take: 1,
        select: { startedAt: true },
      },
    },
  });
  const byPosition = new Map(lessons.map((lesson) => [`${lesson.skill.slug}:${lesson.order}`, lesson]));

  for (const file of files) {
    for (const exported of file.lessons) {
      const lesson = byPosition.get(`${file.skill}:${exported.order}`)!;
      const plan = planLessonLoad(file.skill, exported, lesson.exercises, tables, lesson.attempts[0]?.startedAt);
      const tags: Prisma.ExercisePatternCreateManyInput[] = [];
      const after = lesson.exercises.at(-1)?.order ?? 0;

      for (const { id, reviewNote, patterns } of plan.approvals) {
        await tx.exercise.update({ where: { id }, data: { ...review, reviewNote } });
        tags.push(...tagLinks(id, patterns));
      }
      if (plan.additions.length) {
        const created = await tx.exercise.createManyAndReturn({
          data: plan.additions.map(({ type, payload, source, reviewNote }, index) => ({
            type,
            payload,
            source,
            reviewNote,
            ...review,
            lessonId: lesson.id,
            order: after + index + 1,
          })),
          select: { id: true, order: true },
        });
        tags.push(...created.flatMap(({ id, order }) => tagLinks(id, plan.additions[order - after - 1].patterns)));
      }
      if (tags.length) await tx.exercisePattern.createMany({ data: tags, skipDuplicates: true });
      counts.added += plan.counts.added;
      counts.approvedDrafts += plan.counts.approvedDrafts;
      counts.kept += plan.counts.kept;
      counts.conflicts.push(...plan.counts.conflicts);
    }
  }
  counts.supersededDrafts = await deleteSupersededDrafts(
    tx,
    lessons.map(({ id }) => id),
  );
  return counts;
}

export function readLiveRelease(def: CourseDefinition, contentDir: string) {
  const { files, unreadable } = readShippedExerciseFiles(contentDir);
  const errors = [...unreadable, ...checkShippedContent(def, files).errors];
  if (errors.length) throw new Error(errors.join("\n"));
  const exercises = files.map(({ raw }) => exportFileSchema.parse(raw));
  const skillDefinitions = new Map(def.units.flatMap((unit) => unit.skills.map((skill) => [skill.slug, skill])));
  for (const file of exercises) {
    for (const lesson of file.lessons) {
      const title = skillDefinitions.get(file.skill)!.lessons[lesson.order - 1].title;
      if (lesson.title !== title) {
        throw new Error(
          `${file.skill} lesson ${lesson.order} is "${lesson.title}" in the exercise file and "${title}" in course.yaml.`,
        );
      }
    }
  }
  const verbs = readVerbFile(contentDir);
  if (new Set(verbs.map(verbKey)).size !== verbs.length)
    throw new Error("verbs.json lists a verb table more than once.");
  const unmarked = unmarkedIrregulars(def, verbs);
  if (unmarked.length) throw new Error(unmarked.join("\n"));
  return { verbs, exercises };
}

/** Validate a release and merge it in one transaction. Existing exercise payloads are immutable. */
export async function loadLiveContent(prisma: PrismaClient, def: CourseDefinition, contentDir: string) {
  const { exercises, verbs } = readLiveRelease(def, contentDir);
  // Concurrent loads must either see the previous release or restart with its committed rows.
  for (let attempt = 1; ; attempt++) {
    try {
      return await prisma.$transaction(
        async (tx) => {
          const course = await syncCourseStructure(tx, def, { live: true });
          const reviewedAt = new Date();
          const verbTables = await mergeVerbTables(tx, course.id, verbs, reviewedAt);
          return { verbTables, exercises: await mergeExercises(tx, course.id, exercises, reviewedAt) };
        },
        { isolationLevel: "Serializable", timeout: 60_000 },
      );
    } catch (error) {
      if (!(error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2034") || attempt === 3)
        throw error;
    }
  }
}
