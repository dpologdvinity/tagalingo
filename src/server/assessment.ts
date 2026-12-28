/**
 * Placement, unit checkpoints and test-outs: tests that are graded like lessons (`submitAnswer` in
 * `lessons.ts`) but earn nothing by playing them.
 *
 *  - Every test is a `LessonAttempt` of its own kind. Questions are served one at a time and only the
 *    next one is ever sent; an answer's right or wrong is never sent back, so a test cannot be used to
 *    read the pool. (Placement picks each question from the answers so far, so it can't be snapshotted
 *    up front: `exerciseIds` grows as it goes. Placement's adaptive flow, and the point where it stops, do
 *    reflect the answers; that is the only signal, and retakes are rate-limited.)
 *  - There are no hearts, XP, streak or gems for playing, and no pattern strength: a test isn't learning.
 *  - Finishing writes the result under the per-learner lock, once (the attempt flips IN_PROGRESS to
 *    COMPLETED by compare-and-swap):
 *      PLACEMENT  lessons of the units the learner knows become `LessonProgress` with source PLACEMENT:
 *                 they unlock the path but are not "played" (no words learned, no practice, no stats).
 *                 It ends once the learner reaches the last unit or fails one (`placementFinished`);
 *      CHECKPOINT a pass crowns the unit (`UnitCrown`), pays `CHECKPOINT_GEMS` once through the ledger
 *                 (`checkpoint:<unitId>`) and records achievement tiers;
 *      TESTOUT    a pass unlocks, like placement, every lesson before the target unit. It pays nothing and
 *                 crowns nothing. One try per unit per hour (`RATE_LIMITS.testOut`).
 */
import "server-only";
import { db } from "@/lib/db";
import { toClientExercise, type ClientExercise } from "@/lib/content/client-view";
import { safeParseExercise, type ExerciseType } from "@/lib/content/schema";
import {
  lessonsToUnlock,
  nextLevel,
  passedTest,
  placedUnits,
  placementFinished,
  placementLength,
  spreadPick,
  testSize,
  UNTESTABLE_TYPES,
  type PlacementAnswer,
} from "@/lib/game/assessment";
import { isPlayableLesson } from "@/lib/game/path";
import { checkpointCredit } from "@/lib/game/gems";
import { dayKey } from "@/lib/game/streak";
import { hash, rng, shuffle } from "@/lib/random";
import type { Rule } from "@/lib/rate-limit";
import { placementKey, RATE_LIMITS, retryInMinutes, testOutKey } from "@/lib/rate-limit";
import type { Prisma, User } from "@/generated/prisma/client";
import { syncAchievementsInTx, type UnlockedAchievement } from "./achievements";
import { creditGems } from "./gems";
import { gradeInTx, LessonError, playable } from "./lessons";
import { lockLearner } from "./lock";
import { consume } from "./rate-limit-db";
import { unitTestPools } from "./test-pools";

export type TestKind = "PLACEMENT" | "CHECKPOINT" | "TESTOUT";

export type TestSpec = { kind: "PLACEMENT" } | { kind: "CHECKPOINT" | "TESTOUT"; unitId: string };

/** A course unit with its lessons, in course order. */
type UnitInfo = {
  id: string;
  order: number;
  title: string;
  lessonIds: string[];
  /** Lessons with approved content (`isPlayableLesson`): the only ones a test unlocks or a checkpoint needs. */
  playableLessonIds: string[];
};

export type StartedTest = {
  attemptId: string;
  kind: TestKind;
  /** Questions in the test. For placement this is the most it asks: it ends early once the learner fails a unit. */
  total: number;
  /** The first question; later ones come back from `answerTest`. */
  exercise: ClientExercise;
  /** The unit the test is about (checkpoint: its own; test-out: the unit being jumped to). */
  unit: { id: string; order: number; title: string } | null;
};

export type TestProgress = {
  /** Questions answered so far. */
  answered: number;
  /** The next question, or null when the test is over and `finishTest` is next. */
  next: ClientExercise | null;
};

export type TestResult = {
  kind: TestKind;
  passed: boolean;
  correct: number;
  total: number;
  /** Placement: the unit the learner starts in. Checkpoint: the unit tested. Test-out: the unit jumped to. */
  unit: { id: string; order: number; title: string } | null;
  /** Lessons this test newly unlocked (placement and a passed test-out). */
  unlockedLessons: number;
  /** A checkpoint that crowned the unit for the first time. */
  crowned: boolean;
  gems: { total: number; balance: number };
  achievements: UnlockedAchievement[];
};

type Client = Prisma.TransactionClient | typeof db;

/** The course's units in order, with their lessons. The app has one course. */
async function loadUnits(client: Client): Promise<UnitInfo[]> {
  const course = await client.course.findFirst({ select: { id: true } });
  if (!course) return [];
  const units = await client.unit.findMany({
    where: { courseId: course.id },
    orderBy: { order: "asc" },
    select: {
      id: true,
      order: true,
      title: true,
      skills: {
        orderBy: { order: "asc" },
        select: {
          lessons: {
            orderBy: { order: "asc" },
            select: { id: true, _count: { select: { exercises: { where: { status: "APPROVED" } } } } },
          },
        },
      },
    },
  });
  return units.map((u) => ({
    id: u.id,
    order: u.order,
    title: u.title,
    lessonIds: u.skills.flatMap((s) => s.lessons.map((l) => l.id)),
    playableLessonIds: u.skills.flatMap((s) =>
      s.lessons.filter((l) => isPlayableLesson(l._count.exercises)).map((l) => l.id),
    ),
  }));
}

/** Approved, testable, valid exercises of a unit (id order), each with the skill it belongs to. */
async function unitPool(client: Client, unitId: string, excludeIds: readonly string[] = []) {
  const rows = await client.exercise.findMany({
    where: {
      status: "APPROVED",
      type: { notIn: [...UNTESTABLE_TYPES] },
      id: { notIn: [...excludeIds] },
      lesson: { skill: { unitId } },
    },
    select: { id: true, type: true, payload: true, lesson: { select: { skillId: true } } },
    orderBy: { id: "asc" },
  });
  return playable(rows).map((p) => ({ ...p, id: p.row.id, group: p.row.lesson.skillId }));
}

async function completedLessonIds(client: Client, userId: string): Promise<Set<string>> {
  const rows = await client.lessonProgress.findMany({ where: { userId }, select: { lessonId: true } });
  return new Set(rows.map((r) => r.lessonId));
}

const pick = (unit: UnitInfo | undefined) => (unit ? { id: unit.id, order: unit.order, title: unit.title } : null);

/** Units that can host questions, in order: the "levels" of the placement staircase. */
async function placementLevels(): Promise<UnitInfo[]> {
  const [units, pools] = await Promise.all([loadUnits(db), unitTestPools()]);
  return units.filter((u) => (pools.get(u.id) ?? 0) > 0);
}

/** The most questions a placement asks over the course as shipped (it usually ends sooner). */
export async function placementQuestionCap(): Promise<number> {
  return placementLength((await placementLevels()).length);
}

/** Use up one try on a rate-limited test, or say when the next one is allowed. */
async function spendTry(key: string, rule: Rule, now: Date): Promise<void> {
  const limit = await consume(key, rule, now);
  if (!limit.allowed)
    throw new LessonError(
      "rate_limited",
      `You can try this test again in ${retryInMinutes(limit.retryAfterSeconds)}. Tip: play the lessons to earn XP meanwhile.`,
    );
}

/** Start a placement, checkpoint or test-out. Any unfinished test of the same kind and unit is abandoned. */
export async function startTest(user: User, spec: TestSpec, now = new Date()): Promise<StartedTest> {
  const units = await loadUnits(db);
  let unit: UnitInfo | undefined;
  let exerciseIds: string[];
  let placementLevelCount = 0;
  let first: ReturnType<typeof toClientExercise>;

  if (spec.kind === "PLACEMENT") {
    const levels = await placementLevels();
    if (levels.length < 2) throw new LessonError("not_found", "The placement test isn't ready yet.");
    placementLevelCount = levels.length;
    const [item] = spreadPick(await unitPool(db, levels[0].id), 1, (xs) =>
      shuffle(xs, rng(hash(`${user.id}:${now.getTime()}`))),
    );
    if (!item) throw new LessonError("not_found", "The placement test isn't ready yet.");
    // Free for a learner who hasn't played a lesson or placed yet (the onboarding case). Any retake spends the
    // hourly try, so placing again can't stand in for the test-out limit or be used to probe the question pool.
    const [played, placed] = await Promise.all([
      db.lessonProgress.count({ where: { userId: user.id, source: "PLAYED" } }),
      db.lessonAttempt.count({ where: { userId: user.id, kind: "PLACEMENT", status: "COMPLETED" } }),
    ]);
    if (played > 0 || placed > 0) await spendTry(placementKey(user.id), RATE_LIMITS.placementRetake, now);
    exerciseIds = [item.id];
    first = toClientExercise(item.id, item.parsed);
  } else {
    unit = units.find((u) => u.id === spec.unitId);
    if (!unit) throw new LessonError("not_found", "That unit doesn't exist.");
    const done = await completedLessonIds(db, user.id);
    // A checkpoint tests the unit itself; a test-out jumps to `unit` by testing the unit before it.
    const tested = spec.kind === "CHECKPOINT" ? unit : units.find((u) => u.order === unit!.order - 1);
    if (!tested) throw new LessonError("invalid", "There is no unit before the first one to test out of.");
    if (spec.kind === "CHECKPOINT") {
      if (!unit.playableLessonIds.every((id) => done.has(id)))
        throw new LessonError("locked", "Finish every lesson in this unit to take its checkpoint.");
    } else {
      const before = units.filter((u) => u.order < unit!.order).flatMap((u) => u.playableLessonIds);
      if (before.every((id) => done.has(id))) throw new LessonError("invalid", "This unit is already open.");
    }
    if (spec.kind === "TESTOUT" && ((await unitTestPools()).get(unit.id) ?? 0) === 0)
      throw new LessonError("not_found", "That unit's lessons aren't ready yet.");
    const pool = await unitPool(db, tested.id);
    const size = testSize(pool.length);
    if (size === 0) throw new LessonError("not_found", "This test isn't ready yet.");
    if (spec.kind === "TESTOUT") await spendTry(testOutKey(user.id, unit.id), RATE_LIMITS.testOut, now);
    const random = rng(hash(`${user.id}:${spec.kind}:${unit.id}:${now.getTime()}`));
    const items = spreadPick(pool, size, (xs) => shuffle(xs, random));
    exerciseIds = items.map((i) => i.id);
    first = toClientExercise(items[0].id, items[0].parsed);
  }

  const kind = spec.kind;
  const attempt = await db.$transaction(async (tx) => {
    await lockLearner(tx, user.id);
    await tx.lessonAttempt.updateMany({
      where: { userId: user.id, kind, status: "IN_PROGRESS", unitId: unit?.id ?? null },
      data: { status: "FAILED", completedAt: now },
    });
    return tx.lessonAttempt.create({
      data: { userId: user.id, kind, unitId: unit?.id ?? null, exerciseIds, startedAt: now },
    });
  });
  return {
    attemptId: attempt.id,
    kind,
    total: spec.kind === "PLACEMENT" ? placementLength(placementLevelCount) : exerciseIds.length,
    exercise: first,
    unit: pick(unit),
  };
}

/** Level (0-based unit index) of each exercise id, for the placement staircase. */
async function levelsOf(client: Client, ids: string[], levels: UnitInfo[]): Promise<Map<string, number>> {
  const rows = await client.exercise.findMany({
    where: { id: { in: ids } },
    select: { id: true, lesson: { select: { skill: { select: { unitId: true } } } } },
  });
  return new Map(rows.map((r) => [r.id, levels.findIndex((u) => u.id === r.lesson.skill.unitId)]));
}

type TestAttempt = { id: string; userId: string; kind: TestKind; exerciseIds: string[] };

/**
 * What to serve after the answers so far: the already-served question that is still unanswered, else
 * (placement) a new one picked from the staircase and appended to the snapshot, else nothing. Called
 * under the learner lock, so a repeated call never serves two different questions.
 */
async function serveNext(tx: Prisma.TransactionClient, attempt: TestAttempt) {
  const answers = await tx.attemptAnswer.findMany({
    where: { attemptId: attempt.id },
    select: { exerciseId: true, correct: true },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
  });
  const answered = answers.length;
  const parsed = async (id: string) => {
    const row = await tx.exercise.findUniqueOrThrow({ where: { id }, select: { id: true, type: true, payload: true } });
    const p = safeParseExercise(row.type as ExerciseType, row.payload);
    if (!p) throw new LessonError("not_found", "That question is no longer available.");
    return toClientExercise(row.id, p);
  };
  const pending = attempt.exerciseIds[answered];
  if (pending) return { answered, next: await parsed(pending) };
  if (attempt.kind !== "PLACEMENT") return { answered, next: null };

  const levels = await placementLevels();
  const levelById = await levelsOf(tx, attempt.exerciseIds, levels);
  const history: PlacementAnswer[] = answers.map((a) => ({
    level: levelById.get(a.exerciseId) ?? 0,
    correct: a.correct,
  }));
  if (placementFinished(history, levels.length)) return { answered, next: null };
  const want = nextLevel(history, levels.length);
  const random = rng(hash(`${attempt.id}:${answered}`));
  // The wanted unit first, then its neighbours outward, in case a unit has run out of unused questions.
  for (const offset of [0, 1, -1, 2, -2, 3, -3, 4, -4, 5, -5, 6, -6, 7, -7]) {
    const unit = levels[want + offset];
    if (!unit) continue;
    const [item] = spreadPick(await unitPool(tx, unit.id, attempt.exerciseIds), 1, (xs) => shuffle(xs, random));
    if (!item) continue;
    await tx.lessonAttempt.update({ where: { id: attempt.id }, data: { exerciseIds: { push: item.id } } });
    return { answered, next: toClientExercise(item.id, item.parsed) };
  }
  return { answered, next: null };
}

/**
 * Grade one answer and serve the next question, in one transaction under the learner lock. Only the question
 * that was served is accepted, so answers can't be taken out of order or used to probe the snapshot. Right and
 * wrong are not sent back.
 */
export async function answerTest(
  userId: string,
  attemptId: string,
  exerciseId: string,
  answer: unknown,
  now = new Date(),
): Promise<TestProgress> {
  return db.$transaction(async (tx) => {
    await lockLearner(tx, userId);
    const attempt = await tx.lessonAttempt.findFirst({ where: { id: attemptId, userId } });
    if (!attempt || attempt.status !== "IN_PROGRESS" || !isTest(attempt.kind))
      throw new LessonError("not_in_progress", "This test is over");
    const answered = await tx.attemptAnswer.count({ where: { attemptId } });
    if (attempt.exerciseIds[answered] !== exerciseId)
      throw new LessonError("invalid", "That isn't the question being asked");
    await gradeInTx(tx, userId, attemptId, exerciseId, answer, now, "test");
    const fresh = await tx.lessonAttempt.findFirstOrThrow({ where: { id: attemptId, userId } });
    return serveNext(tx, { id: fresh.id, userId, kind: attempt.kind, exerciseIds: fresh.exerciseIds });
  });
}

const isTest = (kind: string): kind is TestKind => kind === "PLACEMENT" || kind === "CHECKPOINT" || kind === "TESTOUT";

/** Finish a test whose last question is answered, and apply its result. Applies once. */
export async function finishTest(userId: string, attemptId: string, now = new Date()): Promise<TestResult> {
  return db.$transaction(async (tx) => {
    await lockLearner(tx, userId);
    const attempt = await tx.lessonAttempt.findFirst({ where: { id: attemptId, userId }, include: { user: true } });
    if (!attempt || attempt.status !== "IN_PROGRESS" || !isTest(attempt.kind))
      throw new LessonError("not_in_progress", "This test is over");
    const kind = attempt.kind;
    const progress = await serveNext(tx, { id: attempt.id, userId, kind, exerciseIds: attempt.exerciseIds });
    if (progress.next) throw new LessonError("incomplete", "Some questions are not answered yet");

    const flipped = await tx.lessonAttempt.updateMany({
      where: { id: attemptId, status: "IN_PROGRESS" },
      data: { status: "COMPLETED", completedAt: now },
    });
    if (flipped.count !== 1) throw new LessonError("not_in_progress", "This test is over");

    const answers = await tx.attemptAnswer.findMany({
      where: { attemptId },
      select: { exerciseId: true, correct: true },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    });
    const correct = answers.filter((a) => a.correct).length;
    const total = attempt.exerciseIds.length;
    const units = await loadUnits(tx);
    const base = { kind, correct, total, unlockedLessons: 0, crowned: false, achievements: [] };
    const gems = { total: 0, balance: attempt.user.gems };

    if (kind === "PLACEMENT") {
      const levels = await placementLevels();
      const levelById = await levelsOf(tx, attempt.exerciseIds, levels);
      const history = answers.map((a) => ({ level: levelById.get(a.exerciseId) ?? 0, correct: a.correct }));
      const known = placedUnits(history, levels.length);
      // Unlock every lesson with approved content before the unit the learner starts in. Lessons without any are
      // never marked done, so content added to them later still has to be played.
      const start = levels[known];
      const before = units.filter((u) => u.order < start.order).map((u) => ({ lessonIds: u.playableLessonIds }));
      const unlocked = await unlockLessons(tx, userId, lessonsToUnlock(before, before.length), now);
      await tx.lessonAttempt.update({ where: { id: attemptId }, data: { passed: true, placedUnits: known } });
      return { ...base, passed: true, unit: pick(start), unlockedLessons: unlocked, gems };
    }

    const unit = units.find((u) => u.id === attempt.unitId);
    const passed = passedTest(correct, total);
    await tx.lessonAttempt.update({ where: { id: attemptId }, data: { passed } });
    if (!unit || !passed) return { ...base, passed, unit: pick(unit), gems };

    if (kind === "TESTOUT") {
      // Only lessons with approved content count as passed; the rest stay to be played once they have content.
      const before = units.filter((u) => u.order < unit.order).map((u) => ({ lessonIds: u.playableLessonIds }));
      const unlocked = await unlockLessons(tx, userId, lessonsToUnlock(before, before.length), now);
      return { ...base, passed, unit: pick(unit), unlockedLessons: unlocked, gems };
    }

    // CHECKPOINT: crown once; the ledger key makes the bonus idempotent even if the crown row exists.
    const crown = await tx.unitCrown.createMany({
      data: [{ userId, unitId: unit.id, crownedAt: now }],
      skipDuplicates: true,
    });
    const paid = await creditGems(tx, attempt.user, dayKey(now, attempt.user.timezone), [
      checkpointCredit(unit.id, unit.title),
    ]);
    const sync = await syncAchievementsInTx(
      tx,
      { id: userId, gems: paid.balance, timezone: attempt.user.timezone },
      now,
    );
    const bonus = paid.credited.reduce((sum, c) => sum + c.amount, 0);
    return {
      ...base,
      passed,
      unit: pick(unit),
      crowned: crown.count === 1,
      achievements: sync.unlocked,
      gems: { total: bonus + sync.unlocked.reduce((s, a) => s + a.gems, 0), balance: sync.balance },
    };
  });
}

/** Mark lessons as completed by placement, leaving anything already played or placed untouched. */
async function unlockLessons(tx: Prisma.TransactionClient, userId: string, lessonIds: string[], now: Date) {
  if (lessonIds.length === 0) return 0;
  const { count } = await tx.lessonProgress.createMany({
    data: lessonIds.map((lessonId) => ({
      userId,
      lessonId,
      firstCompletedAt: now,
      timesCompleted: 0,
      source: "PLACEMENT" as const,
    })),
    skipDuplicates: true,
  });
  return count;
}
