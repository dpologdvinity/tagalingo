/**
 * The content Studio's data layer (reviewer-only): read models for the review pages, and the writes
 * behind the Studio's server actions (verb tables, grammar-card flags, exercise pattern tags). Stories are
 * listed read-only: they are edited in `content/<lang>/stories/` and loaded by `content:load`.
 *
 * The writes are plain functions that take the acting user (or the course definition) as an
 * argument and return a `StudioResult`; they never check the role. `app/actions/studio.ts` wraps
 * each in a reviewer check and revalidation, which keeps this file testable without a session.
 */
import "server-only";
import { z } from "zod";
import { db } from "@/lib/db";
import { loadCourseFile, type CourseDefinition } from "@/lib/content/course";
import { courseVerbs, entryFor } from "@/lib/content/grammar-persist";
import { patternCardSchema, type PatternCard } from "@/lib/content/grammar-schema";
import { COURSE_FILE } from "@/lib/content/paths";
import { lintExercise, safeParseExercise, type ExerciseType, type ParsedExercise } from "@/lib/content/schema";
import { safeParseStoryPayload, storyCounts } from "@/lib/content/story-schema";
import { diffFromRule, type VerbTableData } from "@/lib/grammar/analyse";
import { verbDrillIssues } from "@/lib/grammar/drill-check";
import { AFFIXES, type Affix, type FormTable } from "@/lib/grammar/types";
import { verbFileEntrySchema } from "@/lib/grammar/verbs-file";
import type { ExerciseSource, ExerciseStatus } from "@/generated/prisma/enums";

/** Teaching is stored on each pattern. Review assignments come from the shipped lesson definition. */
function lessonReviewPatterns(courseSlug: string, skillSlug: string): string[][] {
  const course = loadCourseFile(COURSE_FILE);
  if (course.course.slug !== courseSlug) return [];
  const skill = course.units.flatMap((unit) => unit.skills).find((s) => s.slug === skillSlug);
  return skill?.lessons.map((lesson) => lesson.uses) ?? [];
}

function patternsForLesson<P extends { lessonId: string; slug: string }>(
  patterns: P[],
  lessonId: string,
  uses: readonly string[] = [],
): P[] {
  return patterns.filter((pattern) => pattern.lessonId === lessonId || uses.includes(pattern.slug));
}

/** What every Studio write reports back to the page. */
export type StudioResult = { ok: true; message: string } | { ok: false; message: string };

const ok = (message: string): StudioResult => ({ ok: true, message });
const fail = (message: string): StudioResult => ({ ok: false, message });

/** One line per validation issue: "completed.0: Too small ...". */
const issueSummary = (error: z.ZodError) =>
  error.issues.map((i) => `${i.path.join(".") || "forms"}: ${i.message}`).join("; ");

/** A table's `forms` JSON, as the verb file stores it. */
const formsSchema = verbFileEntrySchema.shape.forms;

export type StudioSkillRow = {
  id: string;
  title: string;
  emoji: string;
  unitTitle: string;
  counts: Record<ReviewStatus, number>;
};

/** The statuses a reviewer sees. RETIRED exercises (a release replaced them) are history, never reviewed. */
export type ReviewStatus = Exclude<ExerciseStatus, "RETIRED">;

/** Why a Studio write to a RETIRED exercise is refused: changing it would bring back a replaced version. */
export const RETIRED_EXERCISE = "A release retired this exercise, so it can't be changed. Edit the current one.";

export async function getStudioOverview(): Promise<StudioSkillRow[]> {
  const [skills, grouped] = await Promise.all([
    db.skill.findMany({
      orderBy: [{ unit: { order: "asc" } }, { order: "asc" }],
      include: { unit: { select: { title: true } }, lessons: { select: { id: true } } },
    }),
    db.exercise.groupBy({ by: ["lessonId", "status"], _count: { _all: true } }),
  ]);
  return skills.map((s) => {
    const lessonIds = new Set(s.lessons.map((l) => l.id));
    const counts: Record<ReviewStatus, number> = { DRAFT: 0, APPROVED: 0, REJECTED: 0 };
    for (const g of grouped) if (g.status !== "RETIRED" && lessonIds.has(g.lessonId)) counts[g.status] += g._count._all;
    return { id: s.id, title: s.title, emoji: s.emoji, unitTitle: s.unit.title, counts };
  });
}

/** Counts for the Studio index's links to the grammar review pages. */
export async function getStudioGrammarCounts(): Promise<{ draftTables: number; openFlags: number }> {
  const [draftTables, openFlags] = await Promise.all([
    db.verbTable.count({ where: { status: "DRAFT" } }),
    db.cardFlag.count({ where: { resolvedAt: null } }),
  ]);
  return { draftTables, openFlags };
}

/** One story as the Studio lists it: where it sits, how long it is, its review note and how many have read it. */
export type StudioStory = {
  slug: string;
  title: string;
  titleEn: string;
  unitTitle: string;
  /** Null when no version is served (the files dropped the story). */
  served: { lines: number; questions: number; reviewNote: string | null } | null;
  retiredVersions: number;
  readers: number;
};

/** Every story in course order, served or not, for the Studio's read-only list. */
export async function getStudioStories(): Promise<StudioStory[]> {
  const stories = await db.story.findMany({
    orderBy: [{ unit: { order: "asc" } }, { order: "asc" }],
    include: {
      unit: { select: { title: true } },
      versions: { select: { status: true, payload: true, reviewNote: true } },
      _count: { select: { progress: true } },
    },
  });
  return stories.map((s) => {
    const live = s.versions.find((v) => v.status === "APPROVED");
    const payload = live ? safeParseStoryPayload(live.payload) : null;
    return {
      slug: s.slug,
      title: s.title,
      titleEn: s.titleEn,
      unitTitle: s.unit.title,
      served: live && payload ? { ...storyCounts(payload), reviewNote: live.reviewNote } : null,
      retiredVersions: s.versions.filter((v) => v.status === "RETIRED").length,
      readers: s._count.progress,
    };
  });
}

export type ReviewExercise = {
  id: string;
  order: number;
  status: ReviewStatus;
  source: ExerciseSource;
  parsed: ParsedExercise | null;
  rawPayload: unknown;
  type: ExerciseType;
  warnings: string[];
  reviewNote: string | null;
  reviewedBy: string | null;
  reviewedAt: Date | null;
  generatedBy: string | null;
  /** The grammar patterns this exercise is tagged with, in course order. */
  patterns: { slug: string; title: string }[];
};

/**
 * The course's APPROVED tables for drill checks. Unlike `loadApprovedVerbTables` a row that no
 * longer parses is skipped, so one hand-edited row cannot take a review page down; the drills on
 * it then warn "no approved table".
 */
async function approvedTablesFor(courseId: string): Promise<VerbTableData[]> {
  const rows = await db.verbTable.findMany({ where: { courseId, status: "APPROVED" } });
  return rows.flatMap(({ root, affix, en, forms }) => {
    const parsed = formsSchema.safeParse(forms);
    return parsed.success ? [{ root, affix, en, forms: parsed.data }] : [];
  });
}

/** The verb drill types whose answers come from a verb table. */
const VERB_DRILL_TYPES = ["conjugate", "paradigm", "find_root"] as const;

/**
 * " 3 approved drills use this table; check them." for a table that is (or was) live, or "" when
 * none do. conjugate and paradigm drills match on root and affix; find_root names only the root.
 */
async function drillsUsingNote(row: { root: string; affix: Affix; status: ExerciseStatus }): Promise<string> {
  if (row.status !== "APPROVED") return "";
  const candidates = await db.exercise.findMany({
    where: { status: "APPROVED", type: { in: [...VERB_DRILL_TYPES] }, payload: { path: ["root"], equals: row.root } },
    select: { type: true, payload: true },
  });
  const count = candidates.filter((e) => {
    const parsed = safeParseExercise(e.type as ExerciseType, e.payload);
    if (parsed?.type === "conjugate" || parsed?.type === "paradigm") return parsed.payload.affix === row.affix;
    return parsed?.type === "find_root";
  }).length;
  if (!count) return "";
  const [uses, them] = count === 1 ? ["drill uses", "it"] : ["drills use", "them"];
  return ` ${count} approved ${uses} this table; check ${them} against the new forms.`;
}

export async function getSkillForReview(skillId: string) {
  const skill = await db.skill.findUnique({
    where: { id: skillId },
    include: {
      unit: { select: { title: true, courseId: true, course: { select: { slug: true } } } },
      words: { orderBy: { tagalog: "asc" } },
      generationRuns: { orderBy: { createdAt: "desc" }, take: 5 },
      lessons: {
        orderBy: { order: "asc" },
        include: {
          exercises: {
            orderBy: [{ order: "asc" }, { createdAt: "asc" }],
            include: {
              reviewedBy: { select: { name: true } },
              generationRun: { select: { provider: true, model: true } },
              patterns: {
                select: { pattern: { select: { slug: true, title: true } } },
                orderBy: [{ pattern: { order: "asc" } }, { pattern: { slug: "asc" } }],
              },
            },
          },
        },
      },
    },
  });
  if (!skill) return null;
  const [tables, patterns] = await Promise.all([
    approvedTablesFor(skill.unit.courseId),
    db.grammarPattern.findMany({
      where: { courseId: skill.unit.courseId },
      orderBy: [{ order: "asc" }, { slug: "asc" }],
      select: { slug: true, title: true, lessonId: true },
    }),
  ]);
  const reviews = lessonReviewPatterns(skill.unit.course.slug, skill.slug);
  return {
    ...skill,
    lessons: skill.lessons.map((l) => ({
      id: l.id,
      order: l.order,
      title: l.title,
      patternOptions: patternsForLesson(patterns, l.id, reviews[l.order - 1]).map(({ slug, title }) => ({
        slug,
        title,
      })),
      // Retired rows stay in the database for learner history but are not part of the review queue.
      exercises: l.exercises.flatMap((e): ReviewExercise[] => {
        if (e.status === "RETIRED") return [];
        const parsed = safeParseExercise(e.type as ExerciseType, e.payload);
        const exercise: ReviewExercise = {
          id: e.id,
          order: e.order,
          status: e.status,
          source: e.source,
          parsed,
          rawPayload: e.payload,
          type: e.type as ExerciseType,
          warnings: parsed
            ? [...lintExercise(parsed), ...verbDrillIssues(parsed, tables)]
            : ["Payload no longer passes validation. Fix it before approving."],
          reviewNote: e.reviewNote,
          reviewedBy: e.reviewedBy?.name ?? null,
          reviewedAt: e.reviewedAt,
          generatedBy: e.generationRun ? `${e.generationRun.provider} (${e.generationRun.model})` : null,
          patterns: e.patterns.map((t) => t.pattern),
        };
        return [exercise];
      }),
    })),
  };
}

export type ReviewVerbTable = {
  id: string;
  root: string;
  affix: Affix;
  en: string;
  /** Null when the stored JSON no longer passes validation; `formsError` says why. */
  forms: FormTable | null;
  formsError?: string;
  irregular: string[];
  status: ReviewStatus;
  reviewNote: string | null;
  reviewedBy: string | null;
  reviewedAt: Date | null;
};

/** The course's verb tables ordered by root then affix, optionally only those with `status`. */
export async function getVerbTablesForReview(status?: ReviewStatus): Promise<ReviewVerbTable[]> {
  const rows = await db.verbTable.findMany({
    where: { status },
    include: { reviewedBy: { select: { name: true } } },
  });
  // Sorted here rather than in SQL so the affixes follow course order, as in verbs.json.
  return rows
    .sort((a, b) => (a.root < b.root ? -1 : a.root > b.root ? 1 : AFFIXES.indexOf(a.affix) - AFFIXES.indexOf(b.affix)))
    .flatMap((r): ReviewVerbTable[] => {
      // content:load updates verb tables in place and never retires one; this only narrows the type.
      if (r.status === "RETIRED") return [];
      const parsed = formsSchema.safeParse(r.forms);
      const table: ReviewVerbTable = {
        id: r.id,
        root: r.root,
        affix: r.affix,
        en: r.en,
        forms: parsed.success ? parsed.data : null,
        ...(parsed.success ? {} : { formsError: issueSummary(parsed.error) }),
        irregular: r.irregular,
        status: r.status,
        reviewNote: r.reviewNote,
        reviewedBy: r.reviewedBy?.name ?? null,
        reviewedAt: r.reviewedAt,
      };
      return [table];
    });
}

/**
 * Store a reviewer's edit of a verb table. `formsJson` is the forms object; every cell must be a
 * non-empty list (index 0 canonical). `irregular` is recomputed against the rules for the table's
 * course.yaml verb entry, so it can never drift from the cells. The status is left alone: editing
 * does not approve.
 */
export async function saveVerbTable(
  def: CourseDefinition,
  userId: string,
  id: string,
  formsJson: string,
): Promise<StudioResult> {
  let json: unknown;
  try {
    json = JSON.parse(formsJson);
  } catch {
    return fail("The forms aren’t valid JSON.");
  }
  const parsed = formsSchema.safeParse(json);
  if (!parsed.success) return fail(`Check the forms. ${issueSummary(parsed.error)}`);

  const row = await db.verbTable.findUnique({ where: { id }, select: { root: true, affix: true, status: true } });
  if (!row) return fail("That verb table no longer exists.");
  let irregular: string[];
  try {
    irregular = diffFromRule(entryFor(courseVerbs(def), row, "Verb table"), row.affix, parsed.data);
  } catch (e) {
    return fail(e instanceof Error ? e.message : "Couldn’t compare the forms with the rules.");
  }
  await db.verbTable.update({
    where: { id },
    data: { forms: parsed.data, irregular, reviewedById: userId, reviewedAt: new Date() },
  });
  return ok(`Saved.${await drillsUsingNote(row)}`);
}

const tableStatus = z.enum(["APPROVED", "REJECTED", "DRAFT"]);

/** Approve, reject or return a verb table to drafts; the note is trimmed, capped at 500, and kept if blank. */
export async function reviewVerbTable(
  userId: string,
  id: string,
  status: string,
  note?: string,
): Promise<StudioResult> {
  const next = tableStatus.safeParse(status);
  if (!next.success) return fail("Unknown status.");
  const row = await db.verbTable.findUnique({ where: { id } });
  if (!row) return fail("That verb table no longer exists.");
  if (next.data === "APPROVED") {
    // Never approve a table the loaders would reject. `irregular` is always the recomputed diff.
    const parsed = formsSchema.safeParse(row.forms);
    if (!parsed.success) return fail(`Fix the forms before approving. ${issueSummary(parsed.error)}`);
  }
  await db.verbTable.update({
    where: { id },
    data: {
      status: next.data,
      reviewedById: userId,
      reviewedAt: new Date(),
      reviewNote: note?.trim() ? note.trim().slice(0, 500) : row.reviewNote,
    },
  });
  const message =
    next.data === "APPROVED" ? "Approved." : next.data === "REJECTED" ? "Rejected." : "Moved back to drafts.";
  // Leaving APPROVED strands the drills built on the table; saying so beats a silent change.
  return ok(next.data === "APPROVED" ? message : message + (await drillsUsingNote(row)));
}

export type ReviewFlag = { id: string; note: string; by: string; createdAt: Date; resolvedAt: Date | null };

export type ReviewPattern = {
  slug: string;
  title: string;
  skillTitle: string;
  /** The card as learners see it (title included); null when the stored JSON is invalid. */
  card: PatternCard | null;
  cardError?: string;
  /** How many exercises are tagged with this pattern. */
  taggedExercises: number;
  /** Oldest first. */
  flags: ReviewFlag[];
};

/** Every grammar pattern in course order, with its card, drill count and flags. */
export async function getGrammarForReview(): Promise<ReviewPattern[]> {
  const patterns = await db.grammarPattern.findMany({
    orderBy: [{ order: "asc" }, { slug: "asc" }],
    include: {
      lesson: { select: { skill: { select: { title: true } } } },
      flags: { orderBy: [{ createdAt: "asc" }, { id: "asc" }], include: { user: { select: { name: true } } } },
      _count: { select: { exercises: true } },
    },
  });
  return patterns.map((p): ReviewPattern => {
    const parsed = patternCardSchema.safeParse(p.card);
    return {
      slug: p.slug,
      title: p.title,
      skillTitle: p.lesson.skill.title,
      card: parsed.success ? { ...parsed.data, title: p.title } : null,
      ...(parsed.success ? {} : { cardError: issueSummary(parsed.error) }),
      taggedExercises: p._count.exercises,
      flags: p.flags.map((f) => ({
        id: f.id,
        note: f.note,
        by: f.user.name,
        createdAt: f.createdAt,
        resolvedAt: f.resolvedAt,
      })),
    };
  });
}

const flagNote = z
  .string()
  .trim()
  .min(1, "Say what is wrong with the card.")
  .max(500, "Keep the note under 500 characters.");

/** Record that `userId` found a problem with a pattern's card. */
export async function flagCard(userId: string, patternSlug: string, note: string): Promise<StudioResult> {
  const parsed = flagNote.safeParse(note);
  if (!parsed.success) return fail(parsed.error.issues[0].message);
  const pattern = await db.grammarPattern.findFirst({ where: { slug: patternSlug }, select: { id: true } });
  if (!pattern) return fail(`There is no grammar pattern “${patternSlug}”.`);
  await db.cardFlag.create({ data: { patternId: pattern.id, userId, note: parsed.data } });
  return ok("Flagged.");
}

/** Mark a flag resolved; resolving one that is already resolved changes nothing. */
export async function resolveFlag(flagId: string): Promise<StudioResult> {
  const { count } = await db.cardFlag.updateMany({
    where: { id: flagId, resolvedAt: null },
    data: { resolvedAt: new Date() },
  });
  if (count === 0 && !(await db.cardFlag.findUnique({ where: { id: flagId }, select: { id: true } })))
    return fail("That flag no longer exists.");
  return ok("Resolved.");
}

/**
 * Replace an exercise's tags with patterns taught or reviewed in its lesson. Reject the entire
 * change if any tag is outside that scope.
 */
export async function setExercisePatterns(exerciseId: string, slugs: string[]): Promise<StudioResult> {
  const exercise = await db.exercise.findUnique({
    where: { id: exerciseId },
    select: {
      status: true,
      lesson: {
        select: {
          id: true,
          order: true,
          skill: { select: { slug: true, unit: { select: { courseId: true, course: { select: { slug: true } } } } } },
        },
      },
    },
  });
  if (!exercise) return fail("That exercise no longer exists.");
  if (exercise.status === "RETIRED") return fail(RETIRED_EXERCISE);
  const wanted = [...new Set(slugs)];
  const { lesson } = exercise;
  const { unit, slug: skillSlug } = lesson.skill;
  const candidates = await db.grammarPattern.findMany({
    where: { courseId: unit.courseId, slug: { in: wanted } },
    select: { id: true, slug: true, lessonId: true },
  });
  const reviews = wanted.length ? lessonReviewPatterns(unit.course.slug, skillSlug) : [];
  const patterns = patternsForLesson(candidates, lesson.id, reviews[lesson.order - 1]);
  const outside = wanted.filter((slug) => !patterns.some((p) => p.slug === slug));
  if (outside.length) return fail(`Choose patterns taught or reviewed in this lesson. Remove ${outside.join(", ")}.`);
  await db.$transaction([
    db.exercisePattern.deleteMany({ where: { exerciseId } }),
    db.exercisePattern.createMany({ data: patterns.map((p) => ({ exerciseId, patternId: p.id })) }),
  ]);
  return ok(patterns.length ? "Patterns saved." : "Patterns cleared.");
}
