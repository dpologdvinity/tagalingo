/**
 * The core loop: start an attempt (a lesson or a practice session), grade answers, complete it.
 *
 * All rules are enforced here on the server; the client is only a view:
 *  - a lesson can be started only if it's unlocked and the learner has a heart left;
 *  - practice reviews finished lessons, works with no hearts and never costs hearts;
 *  - every attempt snapshots exactly which exercises it served (`exerciseIds`), and only
 *    those can be answered; completion requires a correct answer for each of them;
 *  - each answer is graded server-side; wrong answers cost a heart in lessons (except
 *    match_pairs and speak, which give live feedback / depend on a microphone);
 *  - running out of hearts fails a lesson attempt;
 *  - Legendary runs (started by `legendary.ts`) are graded and completed here like lessons, but cost no
 *    hearts: the mistake past `LEGENDARY_MAX_MISTAKES` fails the run instead, and a pass pays the Legendary XP
 *    once per unit (the `UnitLegendary` row its first pass writes);
 *  - completion is idempotent (the attempt flips IN_PROGRESS → COMPLETED exactly once);
 *  - the first answer to an exercise in an attempt (speak skips aside) updates the learner's
 *    strength in each grammar pattern it drills; completing a lesson unlocks the patterns it teaches;
 *  - placement, checkpoint and test-out attempts are graded here too (`gradeInTx` with scope "test", never `submitAnswer`) but never completed
 *    here: they have no hearts, never touch pattern strength, take one answer per question and are
 *    finished by `assessment.ts`;
 *  - completion settles streak freezes first, then pays gems (lesson, perfect and streak-milestone
 *    credits through the ledger in `gems.ts`) under the same per-learner lock, so a replay never pays twice;
 *    it then records any achievement tiers the learner just reached (`achievements.ts`).
 */
import "server-only";
import { db } from "@/lib/db";
import { heartRefillMs } from "@/lib/env";
import { toClientExercise, type ClientExercise } from "@/lib/content/client-view";
import { loadApprovedVerbTables } from "@/lib/content/grammar-persist";
import { safeParseExercise, type ExerciseType, type ParsedExercise } from "@/lib/content/schema";
import { knownWordCheck } from "@/lib/explain/known-words";
import { gradeAnswer, type GradeContext } from "@/lib/game/grading";
import { liveHearts, loseHeart, MAX_HEARTS } from "@/lib/game/hearts";
import {
  lessonGemCredits,
  lessonKey,
  milestoneCredits,
  milestoneKey,
  perfectKey,
  STREAK_MILESTONES,
  type GemCredit,
} from "@/lib/game/gems";
import { applyLessonToStreak, dayKey } from "@/lib/game/streak";
import { effectiveStrength, updateStrength } from "@/lib/game/strength";
import { legendaryMistakesLeft, legendaryRunOver, xpForLegendary } from "@/lib/game/legendary";
import { xpForLesson, xpForPractice, type XpAward } from "@/lib/game/xp";
import type { VerbForm } from "@/lib/grammar/types";
import { hash, rng, shuffle } from "@/lib/random";
import type { Prisma, User } from "@/generated/prisma/client";
import { joinLeagueIfEarned } from "./league";
import { recordDailyActivity } from "./activity";
import { lockLearner } from "./lock";
import { canPlayLesson } from "./course";
import { attemptGrammar, cardOf, weakestPatterns, type LessonCard } from "./grammar";
import { getDueReviewIds } from "./review";
import { weakestWords } from "./words";
import { creditGems, lessonGemsToday, paidKeys } from "./gems";
import { countQuestsReady } from "./quests";
import { syncAchievementsInTx, type UnlockedAchievement } from "./achievements";
import { settleStreakInTx } from "./streak";
import { recordXpEvents } from "./boost";

export class LessonError extends Error {
  constructor(
    readonly code:
      | "not_found"
      | "locked"
      | "no_hearts"
      | "review_caught_up"
      | "not_in_progress"
      | "incomplete"
      | "invalid"
      | "rate_limited",
    message: string,
  ) {
    super(message);
    this.name = "LessonError";
  }
}

/** Exercise types whose mistakes never cost a heart. */
const FREE_MISTAKES: ReadonlySet<ExerciseType> = new Set(["match_pairs", "speak"]);

/** Max exercises in one practice session. */
export const PRACTICE_SIZE = 10;

/** Attempt kinds that are tests (see `assessment.ts`): graded like lessons but with no hearts, XP or gems. */
export const TEST_KINDS: ReadonlySet<string> = new Set(["PLACEMENT", "CHECKPOINT", "TESTOUT"]);

type ExerciseRow = { id: string; type: string; payload: unknown };

/** Parse rows, silently dropping any that no longer validate (never serve corrupt content). */
export function playable<T extends ExerciseRow>(rows: T[]): { row: T; parsed: ParsedExercise }[] {
  return rows.flatMap((row) => {
    const parsed = safeParseExercise(row.type as ExerciseType, row.payload);
    return parsed ? [{ row, parsed }] : [];
  });
}

const APPROVED_IN_ORDER = {
  where: { status: "APPROVED" as const },
  orderBy: [{ order: "asc" as const }, { createdAt: "asc" as const }],
};

export type LessonInfo = { id: string; title: string; skillTitle: string; skillEmoji: string };

/** Lesson header info for the player page; throws if missing or locked. */
export async function getLessonInfo(userId: string, lessonId: string): Promise<LessonInfo> {
  const lesson = await db.lesson.findUnique({ where: { id: lessonId }, include: { skill: true } });
  if (!lesson) throw new LessonError("not_found", "Lesson not found");
  if (!(await canPlayLesson(userId, lessonId))) throw new LessonError("locked", "This lesson is still locked");
  return { id: lesson.id, title: lesson.title, skillTitle: lesson.skill.title, skillEmoji: lesson.skill.emoji };
}

export type StartedAttempt = {
  attemptId: string;
  exercises: ClientExercise[];
  /** Every grammar pattern tagged on a served exercise, in course order. */
  cards: LessonCard[];
  /** Exercise id → slugs of the patterns it drills; untagged exercises are absent. */
  exercisePatterns: Record<string, string[]>;
};

/** Start a lesson: snapshot its approved exercises and return them (without answers). */
export async function startAttempt(user: User, lessonId: string, now = new Date()): Promise<StartedAttempt> {
  if (!(await canPlayLesson(user.id, lessonId))) throw new LessonError("locked", "This lesson is still locked");
  if (liveHearts(user, now, heartRefillMs()).hearts <= 0) throw new LessonError("no_hearts", "You're out of hearts");
  const lesson = await db.lesson.findUnique({ where: { id: lessonId }, include: { exercises: APPROVED_IN_ORDER } });
  const items = playable(lesson?.exercises ?? []);
  if (items.length === 0) throw new LessonError("not_found", "This lesson has no approved exercises yet");
  const exerciseIds = items.map((i) => i.row.id);
  const attempt = await db.lessonAttempt.create({ data: { userId: user.id, kind: "LESSON", lessonId, exerciseIds } });
  return {
    attemptId: attempt.id,
    exercises: items.map((i) => toClientExercise(i.row.id, i.parsed)),
    ...(await attemptGrammar(user.id, exerciseIds, lessonId)),
  };
}

export type PracticeScope =
  | { skillId: string }
  | { unitId: string }
  | { patternSlug: string }
  | { weakGrammar: true }
  | { weakWords: true }
  | { dueReview: true };

type Playable = ReturnType<typeof playable<ExerciseRow>>[number];
type Picked = { picked: Playable[]; scope: Prisma.LessonAttemptUncheckedCreateInput };

/** A random mix of approved exercises from the learner's finished lessons in a skill or unit. */
async function lessonPractice(
  userId: string,
  scope: { skillId: string } | { unitId: string },
  random: () => number,
): Promise<Picked> {
  const inScope = "skillId" in scope ? { skillId: scope.skillId } : { skill: { unitId: scope.unitId } };
  const finished = await db.lessonProgress.findMany({
    where: { userId, source: "PLAYED", lesson: inScope },
    select: { lessonId: true },
  });
  if (finished.length === 0) throw new LessonError("locked", "Finish a lesson here first, then practise it.");
  const rows = await db.exercise.findMany({
    where: { lessonId: { in: finished.map((f) => f.lessonId) }, status: "APPROVED" },
    select: { id: true, type: true, payload: true },
    orderBy: { id: "asc" },
  });
  return { picked: shuffle(playable(rows), random).slice(0, PRACTICE_SIZE), scope: { userId, ...scope } };
}

/**
 * For each pattern id, its approved exercises from lessons the learner has finished, shuffled.
 * An exercise drilling several of the patterns appears in each of their lists.
 */
async function taggedExercises(userId: string, patternIds: string[], random: () => number) {
  const rows = await db.exercise.findMany({
    where: {
      status: "APPROVED",
      patterns: { some: { patternId: { in: patternIds } } },
      lesson: { progress: { some: { userId, source: "PLAYED" } } },
    },
    select: { id: true, type: true, payload: true, patterns: { select: { patternId: true } } },
    orderBy: { id: "asc" },
  });
  const items = shuffle(playable(rows), random);
  return patternIds.map((id) => items.filter((i) => i.row.patterns.some((p) => p.patternId === id)));
}

/** One item from each list in turn, skipping exercises already taken, until `size` or all lists run out. */
function interleave(lists: Playable[][], size: number): Playable[] {
  const out: Playable[] = [];
  const taken = new Set<string>();
  for (let i = 0; out.length < size && lists.some((l) => i < l.length); i++) {
    for (const item of lists.map((l) => l[i])) {
      if (!item || taken.has(item.row.id) || out.length >= size) continue;
      taken.add(item.row.id);
      out.push(item);
    }
  }
  return out;
}

/** Drills for one pattern, or mixed drills for the learner's weakest patterns. */
async function grammarPractice(
  userId: string,
  scope: { patternSlug: string } | { weakGrammar: true },
  now: Date,
  random: () => number,
): Promise<Picked> {
  if ("patternSlug" in scope) {
    const pattern = await db.grammarPattern.findFirst({ where: { slug: scope.patternSlug }, select: { id: true } });
    if (!pattern) throw new LessonError("not_found", "That grammar pattern doesn't exist.");
    const [drills] = await taggedExercises(userId, [pattern.id], random);
    return { picked: drills.slice(0, PRACTICE_SIZE), scope: { userId, patternId: pattern.id } };
  }
  const slugs = await weakestPatterns(userId, now);
  const patterns = await db.grammarPattern.findMany({
    where: { slug: { in: slugs } },
    select: { id: true, slug: true },
  });
  const ids = slugs.flatMap((slug) => patterns.filter((p) => p.slug === slug).map((p) => p.id));
  if (ids.length === 0)
    throw new LessonError("not_found", "Answer a few more grammar drills first, then practise your weakest ones.");
  return {
    picked: interleave(await taggedExercises(userId, ids, random), PRACTICE_SIZE),
    scope: { userId, weakGrammar: true },
  };
}

/** Mixed drills for the learner's weakest vocabulary: one exercise per weak word in turn. */
async function wordPractice(userId: string, now: Date, random: () => number): Promise<Picked> {
  const weak = await weakestWords(userId, now);
  if (weak.length === 0)
    throw new LessonError("not_found", "No weak words right now. Answer a few more questions, then try again.");
  const rows = await db.exercise.findMany({
    where: { id: { in: weak.flatMap((w) => w.exerciseIds) }, status: "APPROVED" },
    select: { id: true, type: true, payload: true },
    orderBy: { id: "asc" },
  });
  const items = new Map(playable(rows).map((item) => [item.row.id, item]));
  const lists = weak.map((w) => shuffle(w.exerciseIds, random).flatMap((id) => items.get(id) ?? []));
  return { picked: interleave(lists, PRACTICE_SIZE), scope: { userId, weakWords: true } };
}

async function spacedReview(userId: string, now: Date): Promise<Picked> {
  const ids = await getDueReviewIds(userId, now);
  const rows = ids.length
    ? await db.exercise.findMany({
        where: { id: { in: ids }, status: "APPROVED" },
        select: { id: true, type: true, payload: true },
      })
    : [];
  const items = new Map(playable(rows).map((item) => [item.row.id, item]));
  const picked: Playable[] = [];
  for (const id of ids) {
    const item = items.get(id);
    if (item) picked.push(item);
    if (picked.length === PRACTICE_SIZE) break;
  }
  if (picked.length === 0) throw new LessonError("review_caught_up", "You're caught up on spaced review.");
  return { picked, scope: { userId } };
}

/** Start practice over finished lessons, using at most PRACTICE_SIZE approved exercises. */
export async function startPractice(user: User, scope: PracticeScope, now = new Date()): Promise<StartedAttempt> {
  const random = rng(hash(`${user.id}:${now.getTime()}`));
  let selection: Picked;
  if ("dueReview" in scope) selection = await spacedReview(user.id, now);
  else if ("weakWords" in scope) selection = await wordPractice(user.id, now, random);
  else if ("skillId" in scope || "unitId" in scope) selection = await lessonPractice(user.id, scope, random);
  else selection = await grammarPractice(user.id, scope, now, random);
  const { picked, scope: data } = selection;
  if (picked.length === 0) throw new LessonError("not_found", "There's nothing to practise here yet.");
  const exerciseIds = picked.map((p) => p.row.id);
  const attempt = await db.lessonAttempt.create({ data: { ...data, kind: "PRACTICE", exerciseIds } });
  return {
    attemptId: attempt.id,
    exercises: picked.map((p) => toClientExercise(p.row.id, p.parsed)),
    ...(await attemptGrammar(user.id, exerciseIds, null)),
  };
}

export type AnswerFeedback = {
  correct: boolean;
  correctAnswer: string;
  typo: boolean;
  skipped: boolean;
  hearts: number;
  nextHeartAt: string | null;
  outOfHearts: boolean;
  /** Legendary only: mistakes the run can still survive (null elsewhere). */
  mistakesLeft: number | null;
  /** Legendary only: this answer was the mistake past the cap, and the run is over. */
  outOfMistakes: boolean;
  /** Why a wrong answer is wrong (wrong verb form, known mistake, ...); null when correct or unexplained. */
  explanation: string | null;
  /** Paradigm only: the hidden cells filled wrongly. */
  wrongCells: VerbForm[] | null;
};

/** Course words change only on content sync, so grading reuses a course's list for a minute. */
const COURSE_WORDS_TTL_MS = 60_000;
const courseWordsCache = new Map<string, { at: number; words: { tl: string }[] }>();

async function courseWords(tx: Prisma.TransactionClient, courseId: string): Promise<{ tl: string }[]> {
  const hit = courseWordsCache.get(courseId);
  if (hit && Date.now() - hit.at < COURSE_WORDS_TTL_MS) return hit.words;
  const rows = await tx.word.findMany({ where: { skill: { unit: { courseId } } }, select: { tagalog: true } });
  const words = rows.map((w) => ({ tl: w.tagalog }));
  courseWordsCache.set(courseId, { at: Date.now(), words });
  return words;
}

/** What grading needs beyond the exercise: the verb's approved tables and the linked patterns' mistakes. */
async function gradeContext(
  tx: Prisma.TransactionClient,
  ex: ParsedExercise,
  lessonId: string,
  patterns: { title: string; card: Prisma.JsonValue }[],
): Promise<GradeContext> {
  const patternMistakes = patterns.flatMap((p) => cardOf(p)?.mistakes ?? []);
  const root = ex.type === "conjugate" || ex.type === "paradigm" ? ex.payload.root : undefined;
  const tagalogSentence =
    ex.type === "transform" ||
    ((ex.type === "word_bank" || ex.type === "type_translation") && ex.payload.promptLang === "en");
  if (root === undefined && !tagalogSentence) return { patternMistakes };
  const lesson = await tx.lesson.findUniqueOrThrow({
    where: { id: lessonId },
    select: { skill: { select: { unit: { select: { courseId: true } } } } },
  });
  const verbTables = await loadApprovedVerbTables(tx, lesson.skill.unit.courseId, root, { skipInvalid: true });
  // A typed Tagalog answer must not pass a different real word off as a typo.
  let isWord: GradeContext["isWord"];
  if (tagalogSentence) {
    isWord = knownWordCheck(await courseWords(tx, lesson.skill.unit.courseId), verbTables);
  }
  return { patternMistakes, verbTables, isWord };
}

/**
 * Fold one graded answer into the learner's progress on each pattern. The stored strength is decayed
 * to `now` first and the answer applied to that: `lastPracticedAt` resets to `now`, so updating the
 * raw value would discard the elapsed decay (a wrong answer after a long gap would raise strength).
 */
async function recordPatternAnswer(
  tx: Prisma.TransactionClient,
  userId: string,
  patternIds: string[],
  correct: boolean,
  now: Date,
) {
  for (const patternId of patternIds) {
    const where = { userId_patternId: { userId, patternId } };
    const prior = await tx.patternProgress.findUnique({ where, select: { strength: true, lastPracticedAt: true } });
    const decayed = prior ? effectiveStrength(prior.strength, prior.lastPracticedAt, now) : 0;
    const strength = updateStrength(decayed, correct);
    const right = correct ? 1 : 0;
    await tx.patternProgress.upsert({
      where,
      create: { userId, patternId, attempts: 1, correct: right, strength, lastPracticedAt: now },
      update: { attempts: { increment: 1 }, correct: { increment: right }, strength, lastPracticedAt: now },
    });
  }
}

/** Set `seenAt` on each pattern's progress where it isn't set yet, creating rows as needed. */
async function markSeen(tx: Prisma.TransactionClient, userId: string, patternIds: string[], now: Date) {
  await tx.patternProgress.createMany({
    data: patternIds.map((patternId) => ({ userId, patternId, seenAt: now })),
    skipDuplicates: true,
  });
  await tx.patternProgress.updateMany({
    where: { userId, patternId: { in: patternIds }, seenAt: null },
    data: { seenAt: now },
  });
}

/** Which attempts a grading call may touch: lessons and practice, or the tests of `assessment.ts`. */
export type GradeScope = "lesson" | "test";

/**
 * Grade one answer inside the caller's transaction, which must already hold `lockLearner`. The scope
 * keeps the two worlds apart: the lesson path answers lessons and practice (and says right or wrong),
 * the test path answers tests (and its caller says nothing), so neither can be used on the other's attempts.
 */
export async function gradeInTx(
  tx: Prisma.TransactionClient,
  userId: string,
  attemptId: string,
  exerciseId: string,
  answer: unknown,
  now: Date,
  scope: GradeScope,
  requestId?: string,
): Promise<AnswerFeedback> {
  const attempt = await tx.lessonAttempt.findFirst({ where: { id: attemptId, userId }, include: { user: true } });
  if (!attempt || attempt.status !== "IN_PROGRESS" || TEST_KINDS.has(attempt.kind) !== (scope === "test"))
    throw new LessonError("not_in_progress", "This lesson attempt is over");

  // Only exercises served in this attempt can be answered. Older attempts (before snapshots)
  // fall back to "any approved exercise in the lesson".
  const served = attempt.exerciseIds.length > 0;
  if (served && !attempt.exerciseIds.includes(exerciseId))
    throw new LessonError("not_found", "Exercise not found in this lesson");
  const row = await tx.exercise.findFirst({
    where: served ? { id: exerciseId } : { id: exerciseId, lessonId: attempt.lessonId ?? "", status: "APPROVED" },
  });
  const parsed = row && safeParseExercise(row.type as ExerciseType, row.payload);
  if (!row || !parsed) throw new LessonError("not_found", "Exercise not found in this lesson");

  const links = await tx.exercisePattern.findMany({
    where: { exerciseId },
    select: { pattern: { select: { id: true, title: true, card: true } } },
  });
  const patterns = links.map((l) => l.pattern);
  const grade = gradeAnswer(parsed, answer);
  const result =
    grade.correct && !grade.typo
      ? grade
      : gradeAnswer(parsed, answer, await gradeContext(tx, parsed, row.lessonId, patterns));
  // Only the first real try counts toward pattern strength: retries of a re-queued exercise would
  // otherwise turn every miss into a hit. A speak skip says nothing about the learner, so neither
  // it nor earlier skips count. Skips are stored as ordinary answers; re-grading tells them apart.
  const earlier = await tx.attemptAnswer.findMany({ where: { attemptId, exerciseId }, select: { answer: true } });
  // A test question is answered once: no second tries, and no re-queue to learn the answer from.
  const isTest = TEST_KINDS.has(attempt.kind);
  if (isTest && earlier.length > 0) throw new LessonError("invalid", "That question was already answered");
  const first = earlier.every((a) => gradeAnswer(parsed, a.answer).skipped === true);
  const saved = await tx.attemptAnswer.create({
    data: { attemptId, exerciseId, correct: result.correct, answer: answer ?? {}, requestId },
    select: { id: true },
  });
  if (first && !result.skipped && !isTest) {
    await recordPatternAnswer(
      tx,
      userId,
      links.map((l) => l.pattern.id),
      result.correct,
      now,
    );
  }

  const refill = heartRefillMs();
  let hearts = liveHearts(attempt.user, now, refill);
  let outOfHearts = false;
  let mistakes = attempt.mistakes;
  let outOfMistakes = false;
  // Free exercises (match pairs, speaking) never count as mistakes: trying to speak shouldn't
  // cost the perfect bonus when skipping doesn't.
  if (!result.correct && !FREE_MISTAKES.has(parsed.type)) {
    await tx.lessonAttempt.update({ where: { id: attemptId }, data: { mistakes: { increment: 1 } } });
    mistakes++;
    // A Legendary run has its own limit instead of hearts: the mistake past the cap ends it.
    if (attempt.kind === "LEGENDARY" && legendaryRunOver(mistakes)) {
      outOfMistakes = true;
      await tx.lessonAttempt.update({ where: { id: attemptId }, data: { status: "FAILED", completedAt: now } });
    }
    // Practice is the way back from zero hearts, so it never costs any.
    if (attempt.kind === "LESSON") {
      const after = loseHeart(attempt.user, now, refill);
      await tx.user.update({ where: { id: userId }, data: after });
      hearts = liveHearts(after, now, refill);
      if (after.hearts === 0) {
        outOfHearts = true;
        await tx.lessonAttempt.update({ where: { id: attemptId }, data: { status: "FAILED", completedAt: now } });
      }
    }
  }
  const feedback: AnswerFeedback = {
    correct: result.correct,
    correctAnswer: result.correctAnswer,
    typo: !!result.typo,
    skipped: !!result.skipped,
    hearts: hearts.hearts,
    nextHeartAt: hearts.nextHeartAt?.toISOString() ?? null,
    outOfHearts,
    mistakesLeft: attempt.kind === "LEGENDARY" ? legendaryMistakesLeft(mistakes) : null,
    outOfMistakes,
    explanation: result.explanation ?? null,
    wrongCells: result.wrongCells ?? null,
  };
  // Keep the feedback so a retry of this request (the response was lost) can replay it.
  if (requestId) await tx.attemptAnswer.update({ where: { id: saved.id }, data: { feedback } });
  return feedback;
}

/**
 * Grade one answer of a lesson or practice attempt. Test attempts are refused (see `GradeScope`).
 * `requestId` makes the call idempotent: the client sends the same id when it retries a request whose
 * response it never saw, and gets the original feedback back (even if that answer ended the attempt)
 * instead of a second grade, heart or mistake.
 */
export async function submitAnswer(
  userId: string,
  attemptId: string,
  exerciseId: string,
  answer: unknown,
  now = new Date(),
  requestId?: string,
): Promise<AnswerFeedback> {
  return db.$transaction(async (tx) => {
    await lockLearner(tx, userId);
    if (requestId) {
      const seen = await tx.attemptAnswer.findFirst({
        where: { attemptId, requestId, attempt: { userId } },
        select: { exerciseId: true, feedback: true },
      });
      if (seen && seen.exerciseId !== exerciseId)
        throw new LessonError("invalid", "That request was already used for another exercise");
      if (seen?.feedback) return seen.feedback as AnswerFeedback;
    }
    return gradeInTx(tx, userId, attemptId, exerciseId, answer, now, "lesson", requestId);
  });
}

export type LessonResult = {
  kind: "LESSON" | "PRACTICE" | "LEGENDARY";
  /** Legendary only: the unit passed, and whether this was its first pass (the one that paid XP). */
  legendary?: { unitId: string; firstPass: boolean };
  xp: XpAward;
  /** Extra XP a running Double XP boost added on top of `xp.total` (0 without one); `todayXp` includes it. */
  boostBonus: number;
  mistakes: number;
  streak: number;
  streakExtended: boolean;
  todayXp: number;
  dailyGoalXp: number;
  goalJustReached: boolean;
  /** Hearts won back by this attempt (practice restores one). */
  heartsRestored: number;
  /** Gems this completion paid (answer-free): the ledger lines, their total and the new balance. */
  gems: {
    lines: { label: string; amount: number }[];
    total: number;
    balance: number;
    /** The daily lesson-gem cap trimmed or dropped a credit. */
    capped: boolean;
    /** A lesson that had already paid its lesson gems today. */
    repeat: boolean;
  };
  /** Quests complete but unclaimed, counted after this completion. */
  questsReady: number;
  /** Achievement tiers this completion unlocked (their gems are already in `gems.balance`). */
  achievements: UnlockedAchievement[];
};

export async function completeAttempt(userId: string, attemptId: string, now = new Date()): Promise<LessonResult> {
  const result = await db.$transaction(async (tx): Promise<LessonResult> => {
    await lockLearner(tx, userId);
    const attempt = await tx.lessonAttempt.findFirst({ where: { id: attemptId, userId }, include: { user: true } });
    // A retry after a lost response: hand back the result stored when it first completed (no second award).
    if (attempt?.status === "COMPLETED" && attempt.result) return attempt.result as LessonResult;
    if (!attempt || attempt.status !== "IN_PROGRESS")
      throw new LessonError("not_in_progress", "This lesson attempt is over");
    if (TEST_KINDS.has(attempt.kind)) throw new LessonError("invalid", "Tests are finished from the test screen");
    // Grading fails a run at the mistake past the cap; this keeps a run that somehow stayed live from paying.
    if (attempt.kind === "LEGENDARY" && legendaryRunOver(attempt.mistakes))
      throw new LessonError("not_in_progress", "This Legendary run is over");

    // Every exercise served in this attempt must have been answered correctly at least once.
    const required = attempt.exerciseIds.length
      ? attempt.exerciseIds
      : playable(
          await tx.exercise.findMany({
            where: { lessonId: attempt.lessonId ?? "", status: "APPROVED", createdAt: { lte: attempt.startedAt } },
            select: { id: true, type: true, payload: true },
          }),
        ).map((p) => p.row.id);
    const correct = await tx.attemptAnswer.findMany({
      where: { attemptId, correct: true },
      select: { exerciseId: true },
      distinct: ["exerciseId"],
    });
    const done = new Set(correct.map((c) => c.exerciseId));
    if (required.some((id) => !done.has(id)))
      throw new LessonError("incomplete", "Some exercises are not finished yet");

    // Compare-and-swap so a double submit can't award XP twice.
    const flipped = await tx.lessonAttempt.updateMany({
      where: { id: attemptId, status: "IN_PROGRESS" },
      data: { status: "COMPLETED", completedAt: now },
    });
    if (flipped.count !== 1) throw new LessonError("not_in_progress", "This lesson attempt is over");

    // Settle missed days against held freezes before this completion counts, and use the settled user
    // from here on (its streak fields and balance are what the writes below are based on).
    const user = await settleStreakInTx(tx, attempt.user, now);
    const isLesson = attempt.kind === "LESSON" && attempt.lessonId !== null;
    const prior = isLesson
      ? await tx.lessonProgress.findUnique({ where: { userId_lessonId: { userId, lessonId: attempt.lessonId! } } })
      : null;
    // A Legendary pass marks the unit; only the pass that creates the row pays, so a replay or a race pays nothing.
    let legendary: LessonResult["legendary"];
    if (attempt.kind === "LEGENDARY" && attempt.unitId) {
      const marked = await tx.unitLegendary.createMany({
        data: [{ userId, unitId: attempt.unitId, achievedAt: now }],
        skipDuplicates: true,
      });
      legendary = { unitId: attempt.unitId, firstPass: marked.count === 1 };
    }
    // A lesson a placement or test-out only unlocked has not been played, so playing it is a first completion.
    const xp = legendary
      ? xpForLegendary({ firstPass: legendary.firstPass })
      : isLesson
        ? xpForLesson({ mistakes: attempt.mistakes, firstCompletion: !prior || prior.source === "PLACEMENT" })
        : xpForPractice({ mistakes: attempt.mistakes });
    const today = dayKey(now, user.timezone);
    const streak = applyLessonToStreak(user, today);

    // Practice wins back one heart (on top of the time-based refill).
    const refill = heartRefillMs();
    const live = liveHearts(user, now, refill);
    const heartsRestored = attempt.kind === "PRACTICE" && live.hearts < MAX_HEARTS ? 1 : 0;
    const heartData = heartsRestored
      ? live.hearts + 1 >= MAX_HEARTS
        ? { hearts: MAX_HEARTS, heartsUpdatedAt: now }
        : { hearts: live.hearts + 1, heartsUpdatedAt: live.heartsUpdatedAt }
      : {};

    // A running boost doubles the session's XP as a separate "boost" event (judged at completion time).
    const reason = legendary ? "legendary" : isLesson ? "lesson" : "practice";
    const { bonus } = await recordXpEvents(tx, user, now, xp.total, reason);
    const earned = xp.total + bonus; // `xpAwarded` keeps the base; the bonus lives in its own XpEvent
    await tx.lessonAttempt.update({ where: { id: attemptId }, data: { xpAwarded: xp.total } });
    // A lesson that extends the streak supersedes an earlier "broken" judgement: the judged gap is covered
    // or gone (e.g. after a westward timezone change), and a stale marker would stop a held freeze from
    // bridging a later miss.
    const updated = await tx.user.update({
      where: { id: userId },
      data: {
        totalXp: { increment: earned },
        currentStreak: streak.currentStreak,
        longestStreak: streak.longestStreak,
        lastStreakDay: streak.lastStreakDay,
        ...(streak.extended ? { streakBrokenOn: null } : {}),
        ...heartData,
      },
    });
    const activity = await recordDailyActivity(tx, user, today, { xp: earned, lessons: 1 });
    if (isLesson) {
      const where = { userId_lessonId: { userId, lessonId: attempt.lessonId! } };
      if (prior?.source === "PLACEMENT") {
        await tx.lessonProgress.update({
          where,
          data: { source: "PLAYED", firstCompletedAt: now, timesCompleted: 1 },
        });
      } else {
        await tx.lessonProgress.upsert({
          where,
          create: { userId, lessonId: attempt.lessonId!, firstCompletedAt: now },
          update: { timesCompleted: { increment: 1 } },
        });
      }
      // The learner has now seen this lesson's grammar cards; quitting part-way leaves them unseen.
      const taught = await tx.grammarPattern.findMany({ where: { lessonId: attempt.lessonId! }, select: { id: true } });
      const patternIds = taught.map((p) => p.id);
      if (patternIds.length > 0) await markSeen(tx, userId, patternIds, now);
    }

    // Gems: lesson credits (lessons only) and streak milestones (both kinds), written in one go.
    const lessonId = attempt.lessonId;
    const keys = [
      ...(isLesson && lessonId ? [lessonKey(lessonId, today), perfectKey(lessonId, today)] : []),
      ...STREAK_MILESTONES.map((m) => milestoneKey(m.days)),
    ];
    const paid = await paidKeys(tx, userId, keys);
    let credits: GemCredit[] = [];
    let capped = false;
    let repeat = false;
    if (isLesson && lessonId) {
      const lesson = lessonGemCredits({
        lessonId,
        day: today,
        mistakes: attempt.mistakes,
        paidKeys: paid,
        earnedToday: await lessonGemsToday(tx, userId, today),
      });
      credits = lesson.credits;
      capped = lesson.capped;
      repeat = lesson.repeat;
    }
    credits = [...credits, ...milestoneCredits({ streak: streak.currentStreak, paidKeys: paid })];
    const paidNow = await creditGems(tx, updated, today, credits);
    const credited = paidNow.credited;
    // Achievements read the rows written above, so they come last; their gems join the balance.
    const unlocks = await syncAchievementsInTx(tx, { id: userId, gems: paidNow.balance, timezone: user.timezone }, now);
    const balance = unlocks.balance;

    const before = activity.xp - earned;
    const fresh: LessonResult = {
      kind: legendary ? "LEGENDARY" : isLesson ? "LESSON" : "PRACTICE",
      ...(legendary && { legendary }),
      xp,
      boostBonus: bonus,
      mistakes: attempt.mistakes,
      streak: streak.currentStreak,
      streakExtended: streak.extended,
      todayXp: activity.xp,
      dailyGoalXp: user.dailyGoalXp,
      goalJustReached: before < user.dailyGoalXp && activity.xp >= user.dailyGoalXp,
      heartsRestored,
      gems: {
        lines: credited.map((c) => ({ label: c.label, amount: c.amount })),
        total: credited.reduce((sum, c) => sum + c.amount, 0),
        balance,
        capped,
        repeat,
      },
      questsReady: await countQuestsReady(tx, updated, now),
      achievements: unlocks.unlocked,
    };
    // Stored so a retry whose response was lost replays this result instead of awarding again.
    await tx.lessonAttempt.update({ where: { id: attemptId }, data: { result: fresh } });
    return fresh;
  });
  // The first XP of a league week seats the learner in a cohort. It is its own transaction after the
  // lesson committed, so a failure here never loses the lesson; the next page load joins instead.
  await joinLeagueIfEarned(userId, now).catch((e) => console.error("league join failed", e));
  return result;
}
