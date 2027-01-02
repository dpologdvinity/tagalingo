/**
 * Install the shipped course in a populated database (`content:load`, the Fly release command) without
 * losing learner history: shipped exercises and story versions that a release edits or drops are retired,
 * never deleted (stories: `story-load.ts`).
 */
import {
  Prisma,
  type Exercise,
  type ExerciseStatus,
  type PrismaClient,
  type VerbTable,
} from "@/generated/prisma/client";
import type { VerbTableData } from "@/lib/grammar/analyse";
import { verbDrillIssues } from "@/lib/grammar/drill-check";
import { readVerbFile, type VerbFileEntry } from "@/lib/grammar/verbs-file";
import type { CourseDefinition } from "./course";
import { loadApprovedVerbTables, unmarkedIrregulars } from "./grammar-persist";
import { canonicalJson, syncCourseStructure } from "./persist";
import { markExercisesReleased, markVerbTablesReleased, releasedExerciseIds, releasedVerbTableIds } from "./released";
import { parseExercise, safeParseExercise, type ExerciseType } from "./schema";
import {
  checkShippedContent,
  exportFileSchema,
  readShippedExerciseFiles,
  readShippedStories,
  type ExportFile,
} from "./shipped";
import { mergeStories } from "./story-load";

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

/** A shipped verb drill disagrees with the approved verb tables; `root` (and `affix`) name its table(s). */
export class DrillMismatchError extends Error {
  constructor(
    message: string,
    readonly root: string,
    readonly affix?: string,
  ) {
    super(message);
    this.name = "DrillMismatchError";
  }
}

/**
 * The release-log message for a drill mismatch: the drill, then the verb-table conflicts behind it (usually a
 * table edited in Studio and not exported) and what to do. `conflicts` are the verb-table load's conflicts,
 * each starting with its `root/affix` key.
 */
export function explainDrillMismatch(error: DrillMismatchError, conflicts: readonly string[]): string {
  const prefix = error.affix ? `${error.root}/${error.affix} ` : `${error.root}/`;
  const causes = conflicts.filter((conflict) => conflict.startsWith(prefix));
  const remedy = causes.length
    ? causes
        .map((conflict) => {
          const [key, ...rest] = conflict.split(" ");
          return `Verb table ${key} in the database differs from verbs.json ${rest.join(" ")}, most likely changed in Studio and not exported.`;
        })
        .join("\n") + "\nExport it (`npm run content:export`) and commit it, or revert it in Studio, then redeploy."
    : "Fix the drill or its table in verbs.json, then redeploy.";
  return `${error.message}\n${remedy}\nNothing was loaded; the previous release keeps serving.`;
}

const newCounts = () => ({ added: 0, approvedDrafts: 0, kept: 0, conflicts: [] as string[], warnings: [] as string[] });
const verbKey = ({ root, affix }: Pick<VerbFileEntry, "root" | "affix">) => `${root}/${affix}`;
const exerciseKey = (type: ExerciseType, payload: unknown) => `${type}:${canonicalJson(payload)}`;
/** Which row stands for a payload stored more than once: a live one, then a human decision, then history. */
const reviewPriority: Record<ExerciseStatus, number> = { DRAFT: 0, RETIRED: 1, REJECTED: 2, APPROVED: 3 };

/** `released`: the release owns the row, because its content is what content:load last loaded (released.ts). */
type ExistingVerb = Pick<VerbTable, "id" | "root" | "affix" | "en" | "forms" | "status" | "reviewNote"> & {
  released: boolean;
};
type ExistingExercise = Pick<Exercise, "id" | "type" | "payload" | "status" | "reviewNote" | "createdAt" | "order"> & {
  released: boolean;
};

/**
 * Plan merging verbs.json into the course's verb tables. A table is keyed by root and affix (unique in the
 * database), so an edited table can't be retired and re-added: when the release owns the approved row it is
 * updated in place. A table that a person edited, rejected or still has as a different draft is a conflict
 * and stays as it is. `released` lists the rows to fingerprint as shipped.
 */
export function planVerbTableLoad(entries: VerbFileEntry[], rows: ExistingVerb[]) {
  const counts = { ...newCounts(), updated: 0 };
  const additions: VerbFileEntry[] = [];
  const approvals: { id: string; irregular: string[]; reviewNote: string | null }[] = [];
  const updates: (Pick<VerbFileEntry, "en" | "forms" | "irregular"> & { id: string; reviewNote: string | null })[] = [];
  const released: string[] = [];
  const existing = new Map(rows.map((row) => [verbKey(row), row]));
  for (const entry of entries) {
    const key = verbKey(entry);
    const row = existing.get(key);
    if (!row) {
      additions.push(entry);
      counts.added++;
      continue;
    }
    const same = row.en === entry.en && canonicalJson(row.forms) === canonicalJson(entry.forms);
    if (row.status === "REJECTED" || (!same && !(row.status === "APPROVED" && row.released))) {
      counts.conflicts.push(`${key} (${row.status.toLowerCase()} table in the database)`);
      continue;
    }
    released.push(row.id);
    if (!same) {
      const { en, forms, irregular } = entry;
      updates.push({ id: row.id, en, forms, irregular, reviewNote: entry.reviewNote || row.reviewNote || null });
      counts.updated++;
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
  const listed = new Set(entries.map(verbKey));
  for (const row of rows) {
    if (row.status === "APPROVED" && !listed.has(verbKey(row)))
      counts.warnings.push(`${verbKey(row)} is approved in the database but not in verbs.json (kept)`);
  }
  return { additions, approvals, updates, released, counts };
}

/**
 * Plan making one lesson's APPROVED exercises match its exported list: the same set, in the file's order
 * (`order` 1, 2, …). `rows` are all the lesson's exercises in their current order.
 *
 * - Every listed verb drill must agree with the approved verb tables (merged first), or the load fails.
 * - A listed exercise already approved is kept (and moved to its position). A matching draft is approved
 *   and a matching retired row is restored (so reverting an edit brings back the original row and its
 *   history); a rejected one is a conflict. Anything else is added.
 * - An approved row the file no longer lists (an edited or removed exercise) is retired when the release
 *   owns it. It is never deleted: answers, review history and in-progress attempts still point at it.
 * - An approved row the release doesn't own (approved or edited in Studio and not exported yet) is kept
 *   after the release's exercises and reported as a warning.
 *
 * `released` lists the existing rows to fingerprint as shipped; the additions are fingerprinted too.
 */
export function planLessonLoad(
  skillSlug: string,
  exported: ExportFile["lessons"][number],
  rows: ExistingExercise[],
  tables: readonly VerbTableData[],
  legacyStartedAt?: Date,
) {
  const counts = { ...newCounts(), restored: 0, retired: 0, reordered: 0 };
  const additions: (Pick<Prisma.ExerciseCreateManyInput, "type" | "payload" | "source" | "reviewNote"> & {
    patterns: string[];
    order: number;
  })[] = [];
  const approvals: { id: string; reviewNote: string | null; patterns: string[]; order: number }[] = [];
  const reorders: { id: string; order: number }[] = [];
  const retirements: string[] = [];
  const released: string[] = [];
  const existing = new Map<string, ExistingExercise>();
  for (const row of rows) {
    const key = exerciseKey(row.type, safeParseExercise(row.type, row.payload)?.payload ?? row.payload);
    const earlier = existing.get(key);
    if (!earlier || reviewPriority[row.status] > reviewPriority[earlier.status]) existing.set(key, row);
  }

  const seen = new Set<string>();
  let order = 0;
  for (const [index, entry] of exported.exercises.entries()) {
    const ex = parseExercise(entry.type, entry.payload);
    const key = exerciseKey(ex.type, ex.payload);
    const row = existing.get(key);
    if (seen.has(key)) {
      counts.kept++;
      continue;
    }
    seen.add(key);
    const location = `${skillSlug} lesson ${exported.order} exercise ${index + 1}`;
    if (row?.status === "REJECTED") {
      counts.conflicts.push(`${location} (rejected in the database)`);
      continue;
    }
    // Every listed drill, kept ones too, must agree with the merged tables: verbs.json may have corrected one.
    const [issue] = verbDrillIssues(ex, tables);
    if (issue) {
      const table = "root" in ex.payload ? ex.payload : { root: "" };
      throw new DrillMismatchError(`${location}: ${issue}`, table.root, "affix" in table ? table.affix : undefined);
    }
    order++;
    if (row?.status === "APPROVED") {
      counts.kept++;
      released.push(row.id);
      if (row.order !== order) reorders.push({ id: row.id, order });
      continue;
    }

    const reviewNote = row?.reviewNote ?? entry.reviewNote ?? null;
    // Legacy attempts infer the exercise set from creation times. A new row keeps an old draft
    // out of that set while publishing the release immediately for future attempts.
    if (row && (!legacyStartedAt || row.createdAt > legacyStartedAt)) {
      approvals.push({ id: row.id, reviewNote, patterns: entry.patterns, order });
      released.push(row.id);
      if (row.status === "RETIRED") counts.restored++;
      else counts.approvedDrafts++;
    } else {
      additions.push({ ...ex, source: entry.source, reviewNote, patterns: entry.patterns, order });
      counts.added++;
    }
  }

  const listed = new Set(released);
  for (const row of rows) {
    if (row.status !== "APPROVED" || listed.has(row.id)) continue;
    if (row.released) {
      retirements.push(row.id);
      counts.retired++;
      continue;
    }
    order++;
    if (row.order !== order) reorders.push({ id: row.id, order });
    counts.warnings.push(
      `${skillSlug} lesson ${exported.order}: approved exercise ${row.id} is not in the release (kept)`,
    );
  }
  counts.reordered = reorders.length;
  return { additions, approvals, reorders, retirements, released, counts };
}

async function mergeVerbTables(
  tx: Prisma.TransactionClient,
  courseId: string,
  entries: VerbFileEntry[],
  reviewedAt: Date,
) {
  const owned = await releasedVerbTableIds(tx, courseId);
  const rows = await tx.verbTable.findMany({ where: { courseId } });
  const plan = planVerbTableLoad(
    entries,
    rows.map((row) => ({ ...row, released: owned.has(row.id) })),
  );
  const review = { status: "APPROVED" as const, reviewedAt };
  const created = plan.additions.length
    ? await tx.verbTable.createManyAndReturn({
        data: plan.additions.map((entry) => ({ ...entry, courseId, ...review, reviewNote: entry.reviewNote || null })),
        select: { id: true },
      })
    : [];
  for (const { id, ...data } of [...plan.approvals, ...plan.updates]) {
    await tx.verbTable.update({ where: { id }, data: { ...data, ...review } });
  }
  await markVerbTablesReleased(tx, [...plan.released, ...created.map(({ id }) => id)]);
  return plan.counts;
}

async function mergeExercises(tx: Prisma.TransactionClient, courseId: string, files: ExportFile[], reviewedAt: Date) {
  const counts = { ...newCounts(), restored: 0, retired: 0, reordered: 0, supersededDrafts: 0 };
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
  const owned = await releasedExerciseIds(
    tx,
    lessons.map(({ id }) => id),
  );

  for (const file of files) {
    for (const exported of file.lessons) {
      const lesson = byPosition.get(`${file.skill}:${exported.order}`)!;
      const rows = lesson.exercises.map((row) => ({ ...row, released: owned.has(row.id) }));
      const plan = planLessonLoad(file.skill, exported, rows, tables, lesson.attempts[0]?.startedAt);
      const tags: Prisma.ExercisePatternCreateManyInput[] = [];

      // Retired rows keep their answers, tags and attempt snapshots; only their status changes.
      if (plan.retirements.length) {
        await tx.exercise.updateMany({ where: { id: { in: plan.retirements } }, data: { status: "RETIRED" } });
      }
      for (const { id, reviewNote, patterns, order } of plan.approvals) {
        await tx.exercise.update({ where: { id }, data: { ...review, reviewNote, order } });
        tags.push(...tagLinks(id, patterns));
      }
      for (const { id, order } of plan.reorders) await tx.exercise.update({ where: { id }, data: { order } });
      const created = plan.additions.length
        ? await tx.exercise.createManyAndReturn({
            data: plan.additions.map(({ type, payload, source, reviewNote, order }) => ({
              type,
              payload,
              source,
              reviewNote,
              ...review,
              lessonId: lesson.id,
              order,
            })),
            select: { id: true, order: true },
          })
        : [];
      // Each addition has its own position, so `order` maps a created row back to its plan entry.
      const additionAt = new Map(plan.additions.map((addition) => [addition.order, addition]));
      tags.push(...created.flatMap(({ id, order }) => tagLinks(id, additionAt.get(order)!.patterns)));
      if (tags.length) await tx.exercisePattern.createMany({ data: tags, skipDuplicates: true });
      await markExercisesReleased(tx, [...plan.released, ...created.map(({ id }) => id)]);
      counts.added += plan.counts.added;
      counts.approvedDrafts += plan.counts.approvedDrafts;
      counts.restored += plan.counts.restored;
      counts.retired += plan.counts.retired;
      counts.reordered += plan.counts.reordered;
      counts.kept += plan.counts.kept;
      counts.conflicts.push(...plan.counts.conflicts);
      counts.warnings.push(...plan.counts.warnings);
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
  return { verbs, exercises, stories: readShippedStories(def, contentDir) };
}

/**
 * Validate a release and merge it in one Serializable transaction, so each lesson's APPROVED exercises
 * match the shipped files (same set, file order) and an unchanged release changes nothing.
 *
 * Exercise payloads are never edited in place: an edited or removed shipped exercise is RETIRED (its
 * answers and in-progress attempts keep working) and the new version added. Verb tables are keyed by root
 * and affix, so an edited one is updated in place. Either only happens to rows the release owns, i.e. rows
 * whose content is still what a release loaded (released.ts). Rows approved or edited in Studio and not
 * exported yet are kept and reported as warnings. Stories load in the same transaction (`mergeStories`).
 */
export async function loadLiveContent(prisma: PrismaClient, def: CourseDefinition, contentDir: string) {
  const { exercises, verbs, stories } = readLiveRelease(def, contentDir);
  // Concurrent loads must either see the previous release or restart with its committed rows.
  for (let attempt = 1; ; attempt++) {
    try {
      return await prisma.$transaction(
        async (tx) => {
          const course = await syncCourseStructure(tx, def, { live: true });
          const reviewedAt = new Date();
          const verbTables = await mergeVerbTables(tx, course.id, verbs, reviewedAt);
          let merged: Awaited<ReturnType<typeof mergeExercises>>;
          try {
            merged = await mergeExercises(tx, course.id, exercises, reviewedAt);
          } catch (error) {
            // Verb-table conflicts are only printed after a successful load, so name the one behind a drill here.
            if (error instanceof DrillMismatchError) throw new Error(explainDrillMismatch(error, verbTables.conflicts));
            throw error;
          }
          return { verbTables, exercises: merged, stories: await mergeStories(tx, course.id, stories) };
        },
        { isolationLevel: "Serializable", timeout: 60_000 },
      );
    } catch (error) {
      if (!(error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2034") || attempt === 3)
        throw error;
    }
  }
}
