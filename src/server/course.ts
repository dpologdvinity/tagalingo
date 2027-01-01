/**
 * Reads the course tree and decorates it with a learner's unlock state.
 */
import "server-only";
import type { Route } from "next";
import { db } from "@/lib/db";
import { loadApprovedVerbTables } from "@/lib/content/grammar-persist";
import type { ClientCard } from "@/lib/content/grammar-schema";
import { MIN_TEST_POOL } from "@/lib/game/assessment";
import { legendaryUnlocked, legendarySize } from "@/lib/game/legendary";
import { buildPath, isPlayableLesson, type LessonState, type SkillState } from "@/lib/game/path";
import type { StrengthLabel } from "@/lib/game/strength";
import type { VerbTableData } from "@/lib/grammar/analyse";
import { getGrammarOverview } from "./grammar";
import { unitTestPools } from "./test-pools";

/**
 * Where a unit's checkpoint stands: `unavailable` (too few testable exercises yet), `locked` (lessons
 * left), `ready`, or `crowned` (passed; it can still be retaken).
 */
export type CheckpointState = "unavailable" | "locked" | "ready" | "crowned";

/**
 * Where a unit's Legendary run stands: `unavailable` (too few drawable exercises), `locked` (lessons left),
 * `ready`, or `legendary` (passed; it can be played again).
 */
export type LegendaryState = "unavailable" | "locked" | "ready" | "legendary";

export type PathView = {
  courseTitle: string;
  units: {
    id: string;
    order: number;
    title: string;
    subtitle: string;
    color: string;
    checkpoint: CheckpointState;
    legendary: LegendaryState;
    /** Offer "Jump here?": the unit is locked, has lessons, and the unit before it can host the test-out. */
    jump: boolean;
    skills: {
      id: string;
      slug: string;
      title: string;
      emoji: string;
      description: string;
      state: SkillState;
      completedLessons: number;
      /** Lessons the learner played themselves: practice needs these, a placement-unlocked lesson doesn't count. */
      playedLessons: number;
      totalLessons: number;
      nextLessonId: string | null;
      lessons: { id: string; title: string; state: LessonState }[];
      /** Titles of the grammar patterns the skill's lessons teach, in course order. */
      patterns: string[];
    }[];
  }[];
};

const APPROVED = { where: { status: "APPROVED" as const } };

export async function getPathForUser(userId: string): Promise<PathView | null> {
  const [course, progress, patterns, crowns, legends, pools] = await Promise.all([
    db.course.findFirst({
      include: {
        units: {
          orderBy: { order: "asc" },
          include: {
            skills: {
              orderBy: { order: "asc" },
              include: {
                lessons: {
                  orderBy: { order: "asc" },
                  include: { _count: { select: { exercises: APPROVED } } },
                },
              },
            },
          },
        },
      },
    }),
    db.lessonProgress.findMany({ where: { userId }, select: { lessonId: true, source: true } }),
    db.grammarPattern.findMany({
      orderBy: [{ order: "asc" }, { slug: "asc" }],
      select: { title: true, lesson: { select: { skillId: true } } },
    }),
    db.unitCrown.findMany({ where: { userId }, select: { unitId: true } }),
    db.unitLegendary.findMany({ where: { userId }, select: { unitId: true } }),
    // A Legendary run draws the same types a test does (`LEGENDARY_TYPES_EXCLUDED` is `UNTESTABLE_TYPES`).
    unitTestPools(),
  ]);
  if (!course) return null;

  const patternTitles = new Map<string, string[]>();
  for (const { title, lesson } of patterns)
    patternTitles.set(lesson.skillId, [...(patternTitles.get(lesson.skillId) ?? []), title]);

  const skills = course.units.flatMap((u) => u.skills);
  const path = buildPath(
    skills.map((s) => ({
      id: s.id,
      lessons: s.lessons.map((l) => ({ id: l.id, playable: isPlayableLesson(l._count.exercises) })),
    })),
    new Set(progress.map((p) => p.lessonId)),
  );
  const stateById = new Map(path.map((p) => [p.id, p]));
  const played = new Set(progress.filter((p) => p.source === "PLAYED").map((p) => p.lessonId));
  const crowned = new Set(crowns.map((c) => c.unitId));
  const legendaryUnits = new Set(legends.map((l) => l.unitId));
  const done = new Set(progress.map((p) => p.lessonId));
  const legendaryOf = (u: (typeof course.units)[number]): LegendaryState => {
    if (legendaryUnits.has(u.id)) return "legendary";
    if (legendarySize(pool(u.id)) === 0) return "unavailable";
    const lessons = u.skills.flatMap((s) =>
      s.lessons.map((l) => ({ playable: isPlayableLesson(l._count.exercises), complete: done.has(l.id) })),
    );
    return legendaryUnlocked(lessons, pool(u.id)) ? "ready" : "locked";
  };
  const pool = (unitId: string | undefined) => (unitId ? (pools.get(unitId) ?? 0) : 0);

  return {
    courseTitle: course.title,
    units: course.units.map((u, i) => ({
      id: u.id,
      order: u.order,
      title: u.title,
      subtitle: u.subtitle,
      color: u.color,
      checkpoint: crowned.has(u.id)
        ? "crowned"
        : pool(u.id) < MIN_TEST_POOL
          ? "unavailable"
          : u.skills.every((s) => stateById.get(s.id)?.state === "complete")
            ? "ready"
            : "locked",
      legendary: legendaryOf(u),
      jump:
        i > 0 &&
        stateById.get(u.skills[0]?.id)?.state === "locked" &&
        pool(u.id) > 0 &&
        pool(course.units[i - 1].id) >= MIN_TEST_POOL,
      skills: u.skills.map((s) => {
        const p = stateById.get(s.id)!;
        return {
          id: s.id,
          slug: s.slug,
          title: s.title,
          emoji: s.emoji,
          description: s.description,
          state: p.state,
          completedLessons: p.completedLessons,
          playedLessons: s.lessons.filter((l) => played.has(l.id)).length,
          totalLessons: p.totalLessons,
          nextLessonId: p.nextLessonId,
          lessons: s.lessons.map((l, i) => ({ id: l.id, title: l.title, state: p.lessons[i].state })),
          patterns: patternTitles.get(s.id) ?? [],
        };
      }),
    })),
  };
}

/** Is `lessonId` open for this learner (active or already completed)? */
export async function canPlayLesson(userId: string, lessonId: string): Promise<boolean> {
  const path = await getPathForUser(userId);
  if (!path) return false;
  for (const unit of path.units)
    for (const skill of unit.skills)
      for (const lesson of skill.lessons) if (lesson.id === lessonId) return lesson.state !== "locked";
  return false;
}

/**
 * Where to send a learner to practise around `lessonId`: its skill if they've finished a lesson
 * there, else its unit, else the unit of their most recent progress. Null if they've finished
 * nothing yet (practice needs finished lessons).
 */
export async function practiceHrefFor(userId: string, lessonId: string): Promise<Route | null> {
  const lesson = await db.lesson.findUnique({ where: { id: lessonId }, include: { skill: true } });
  if (!lesson) return null;
  const done = (where: object) => db.lessonProgress.count({ where: { userId, source: "PLAYED", lesson: where } });
  if (await done({ skillId: lesson.skillId })) return `/practice?skill=${lesson.skillId}` as Route;
  if (await done({ skill: { unitId: lesson.skill.unitId } })) return `/practice?unit=${lesson.skill.unitId}` as Route;
  const latest = await db.lessonProgress.findFirst({
    where: { userId, source: "PLAYED" },
    orderBy: { firstCompletedAt: "desc" },
    include: { lesson: { include: { skill: true } } },
  });
  return latest ? (`/practice?unit=${latest.lesson.skill.unitId}` as Route) : null;
}

export type SkillPageData = {
  id: string;
  slug: string;
  title: string;
  emoji: string;
  description: string;
  unitId: string;
  unitTitle: string;
  tips: string[];
  dialogues: { lesson: number; lines: [string, string, string][] }[];
  words: {
    tl: string;
    en: string;
    pos: string;
    notes: string | null;
    exampleTl: string | null;
    exampleEn: string | null;
    pic: string | null;
  }[];
  state: PathView["units"][number]["skills"][number]["state"];
  nextLessonId: string | null;
  completedLessons: number;
  /** Lessons played by the learner (see `PathView`); practice and conversations need one. */
  playedLessons: number;
  totalLessons: number;
  /** Grammar patterns the skill's lessons teach; the card is withheld until the learner unlocks it. */
  patterns: { slug: string; title: string; card: ClientCard | null; unlocked: boolean; label: StrengthLabel }[];
  /** Approved tables for the verbs drilled in the skill's finished lessons (roots of their conjugate, paradigm and find_root exercises). */
  verbTables: VerbTableData[];
};

/** Exercise types whose payload names the verb root they drill. */
const VERB_EXERCISE_TYPES = ["conjugate", "paradigm", "find_root"] as const;

/**
 * Approved verb tables for the roots drilled by approved verb exercises in the given (finished)
 * lessons. The schema has no skill-to-verb relation, so the exercises define which verbs a skill is
 * about. A table is the answer to those drills, so only finished lessons contribute.
 */
async function verbTablesDrilledIn(courseId: string, lessonIds: string[]): Promise<VerbTableData[]> {
  if (!lessonIds.length) return [];
  const exercises = await db.exercise.findMany({
    where: { lessonId: { in: lessonIds }, type: { in: [...VERB_EXERCISE_TYPES] }, status: "APPROVED" },
    select: { payload: true },
  });
  const roots = new Set<string>();
  for (const { payload } of exercises) {
    const root = (payload as { root?: unknown } | null)?.root;
    if (typeof root === "string") roots.add(root);
  }
  if (!roots.size) return [];
  return (await loadApprovedVerbTables(db, courseId)).filter((t) => roots.has(t.root));
}

/** Everything the skill page shows: tips, word list (flashcards), dialogues, grammar and progress. */
export async function getSkillPage(userId: string, slug: string): Promise<SkillPageData | null> {
  const [skill, path] = await Promise.all([
    db.skill.findUnique({
      where: { slug },
      include: {
        unit: { select: { id: true, title: true, courseId: true } },
        words: { orderBy: { id: "asc" } },
        lessons: { where: { progress: { some: { userId, source: "PLAYED" } } }, select: { id: true, order: true } },
      },
    }),
    getPathForUser(userId),
  ]);
  if (!skill || !path) return null;
  const view = path.units.flatMap((u) => u.skills).find((s) => s.id === skill.id);
  if (!view) return null;
  // Only lessons the learner played reveal dialogues and verb tables; a placement-unlocked lesson hasn't been drilled.
  const finishedLessonOrders = new Set(skill.lessons.map((lesson) => lesson.order));
  const playedIds = new Set(skill.lessons.map((lesson) => lesson.id));
  const [overview, verbTables] = await Promise.all([
    getGrammarOverview(userId, new Date()),
    verbTablesDrilledIn(
      skill.unit.courseId,
      view.lessons.filter((l) => l.state === "complete" && playedIds.has(l.id)).map((l) => l.id),
    ),
  ]);
  return {
    id: skill.id,
    slug: skill.slug,
    title: skill.title,
    emoji: skill.emoji,
    description: skill.description,
    unitId: skill.unit.id,
    unitTitle: skill.unit.title,
    tips: skill.tips,
    // Conversations double as the answers to dialogue exercises, so only show the ones from
    // lessons the learner has already finished.
    dialogues: (Array.isArray(skill.dialogues) ? (skill.dialogues as SkillPageData["dialogues"]) : []).filter((d) =>
      finishedLessonOrders.has(d.lesson),
    ),
    words: skill.words.map((w) => ({
      tl: w.tagalog,
      en: w.english,
      pos: w.partOfSpeech,
      notes: w.notes,
      exampleTl: w.exampleTl,
      exampleEn: w.exampleEn,
      pic: w.pic,
    })),
    state: view.state,
    nextLessonId: view.nextLessonId,
    completedLessons: view.completedLessons,
    playedLessons: playedIds.size,
    totalLessons: view.totalLessons,
    patterns: overview
      .filter((p) => p.skillId === skill.id)
      .map(({ slug, title, card, unlocked, label }) => ({ slug, title, card, unlocked, label })),
    verbTables,
  };
}
