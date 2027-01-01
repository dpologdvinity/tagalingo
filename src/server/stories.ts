/**
 * Stories on the server: the Stories page, starting a read, grading its questions and completing it.
 *
 * All rules are enforced here; the story player is only a view:
 *  - a story unlocks when the first lesson of its unit is complete (`storyState`), and only its served
 *    (APPROVED) version is started; a read keeps the version it started even if a release retires it;
 *  - the client gets `toClientStory` (no answers, no hidden lines) and glosses for the words it shows; the
 *    line a missing-word or order question hid comes back with the right answer;
 *  - every answer is graded here (`gradeStoryAnswer`) under the learner lock, idempotently by request id;
 *    a wrong answer is retried and counts as a mistake, and there are no hearts;
 *  - completion needs every question answered right, flips the read IN_PROGRESS → COMPLETED exactly once
 *    and stores its result for a retried request. It counts like a lesson for the streak, the daily goal
 *    (XP and the day's session count), Double XP, streak-milestone gems, quests (through XP) and
 *    achievements; the first read of a story pays first-read XP once (`xpForStory`), keyed by the story
 *    in `StoryProgress`, so an edited version never pays it again.
 */
import "server-only";
import { db } from "@/lib/db";
import { loadApprovedVerbTables } from "@/lib/content/grammar-persist";
import { revealedLine, toClientStory, type ClientStory } from "@/lib/content/story-client-view";
import { storyGlossary } from "@/lib/content/story-glosses";
import { safeParseStoryPayload } from "@/lib/content/story-schema";
import { milestoneCredits, milestoneKey, STREAK_MILESTONES } from "@/lib/game/gems";
import {
  firstTryCorrect,
  gradeStoryAnswer,
  questionSteps,
  storyState,
  unansweredQuestions,
  unlockHint,
  type StoryState,
} from "@/lib/game/stories";
import { applyLessonToStreak, dayKey } from "@/lib/game/streak";
import { xpForStory } from "@/lib/game/xp";
import type { Prisma } from "@/generated/prisma/client";
import { syncAchievementsInTx } from "./achievements";
import { recordDailyActivity } from "./activity";
import { recordXpEvents } from "./boost";
import { creditGems, paidKeys } from "./gems";
import { joinLeagueIfEarned } from "./league";
import type { LessonResult } from "./lessons";
import { lockLearner } from "./lock";
import { countQuestsReady } from "./quests";
import { settleStreakInTx } from "./streak";

export class StoryError extends Error {
  constructor(
    readonly code: "not_found" | "locked" | "not_in_progress" | "incomplete" | "invalid",
    message: string,
  ) {
    super(message);
    this.name = "StoryError";
  }
}

const SERVED = { where: { status: "APPROVED" as const }, take: 1 };

/** Stories with a served version, in course order, with what deciding their state needs. */
async function courseStories() {
  return db.story.findMany({
    where: { versions: { some: { status: "APPROVED" } } },
    orderBy: [{ unit: { order: "asc" } }, { order: "asc" }],
    include: {
      unit: {
        select: {
          id: true,
          title: true,
          subtitle: true,
          color: true,
          order: true,
          skills: {
            orderBy: { order: "asc" },
            take: 1,
            select: { lessons: { orderBy: { order: "asc" }, take: 1, select: { id: true, title: true } } },
          },
        },
      },
    },
  });
}

type CourseStory = Awaited<ReturnType<typeof courseStories>>[number];

/** The lesson whose completion opens a unit's stories: the first lesson of its first skill. */
const unlockingLesson = (story: CourseStory) => story.unit.skills[0]?.lessons[0] ?? null;

export type StoryListItem = {
  slug: string;
  title: string;
  titleEn: string;
  state: StoryState;
  /** Why a locked story is locked; null otherwise. */
  hint: string | null;
  /** The best read: questions right on the first try out of those asked; null before the first read. */
  best: { correct: number; total: number } | null;
  timesCompleted: number;
};

export type StoryUnit = {
  unit: { id: string; title: string; subtitle: string; color: string; order: number };
  stories: StoryListItem[];
};

/** The Stories page: every served story, grouped by unit in course order, with the learner's state. */
export async function listStories(userId: string): Promise<StoryUnit[]> {
  const stories = await courseStories();
  const lessonIds = stories.flatMap((s) => unlockingLesson(s)?.id ?? []);
  const [done, progress] = await Promise.all([
    db.lessonProgress.findMany({ where: { userId, lessonId: { in: lessonIds } }, select: { lessonId: true } }),
    db.storyProgress.findMany({ where: { userId, storyId: { in: stories.map((s) => s.id) } } }),
  ]);
  const started = new Set(done.map((d) => d.lessonId));
  const read = new Map(progress.map((p) => [p.storyId, p]));
  const units: StoryUnit[] = [];
  for (const story of stories) {
    const lesson = unlockingLesson(story);
    const mine = read.get(story.id);
    const state = storyState({ unitStarted: !!lesson && started.has(lesson.id), completed: !!mine });
    const item: StoryListItem = {
      slug: story.slug,
      title: story.title,
      titleEn: story.titleEn,
      state,
      hint:
        state === "locked"
          ? lesson
            ? unlockHint({ lessonTitle: lesson.title, unitTitle: story.unit.title })
            : "This unit has no lessons yet."
          : null,
      best: mine ? { correct: mine.bestCorrect, total: mine.bestTotal } : null,
      timesCompleted: mine?.timesCompleted ?? 0,
    };
    const { id, title, subtitle, color, order } = story.unit;
    const unit = { id, title, subtitle, color, order };
    const group = units.at(-1);
    if (group?.unit.id === unit.id) group.stories.push(item);
    else units.push({ unit, stories: [item] });
  }
  return units;
}

/** Stories the learner can open now that they haven't read yet (the count on /learn). */
export function unreadOpenStories(units: readonly StoryUnit[]): number {
  return units.flatMap((u) => u.stories).filter((s) => s.state === "open").length;
}

export type StoryHeader = { slug: string; title: string; titleEn: string; unitTitle: string };

/** A served story the learner may read, with its served version; throws `not_found` or `locked`. */
async function openStory(userId: string, slug: string) {
  const story = await db.story.findFirst({
    where: { slug, versions: { some: { status: "APPROVED" } } },
    include: {
      versions: SERVED,
      unit: {
        select: {
          title: true,
          courseId: true,
          skills: {
            orderBy: { order: "asc" },
            take: 1,
            select: { lessons: { orderBy: { order: "asc" }, take: 1, select: { id: true } } },
          },
        },
      },
    },
  });
  const version = story?.versions[0];
  const payload = version && safeParseStoryPayload(version.payload);
  if (!story || !version || !payload) throw new StoryError("not_found", "That story doesn't exist.");
  const lessonId = story.unit.skills[0]?.lessons[0]?.id;
  const [unitStarted, read] = await Promise.all([
    lessonId ? db.lessonProgress.count({ where: { userId, lessonId } }) : 0,
    db.storyProgress.count({ where: { userId, storyId: story.id } }),
  ]);
  if (storyState({ unitStarted: unitStarted > 0, completed: read > 0 }) === "locked")
    throw new StoryError("locked", "This story is still locked.");
  return { story, version, payload };
}

/** The story page header; throws `not_found` or `locked`. */
export async function getStoryHeader(userId: string, slug: string): Promise<StoryHeader> {
  const { story } = await openStory(userId, slug);
  return { slug: story.slug, title: story.title, titleEn: story.titleEn, unitTitle: story.unit.title };
}

/** Glossing reads the course glossary and verb tables; both change only on a content load. */
async function glossSources(courseId: string) {
  const [words, tables] = await Promise.all([
    db.word.findMany({ where: { skill: { unit: { courseId } } }, select: { tagalog: true, english: true } }),
    loadApprovedVerbTables(db, courseId, undefined, { skipInvalid: true }),
  ]);
  return { words: words.map((w) => ({ tl: w.tagalog, en: w.english })), tables };
}

/** Everything the learner can read before answering: lines, the text around blanks, tiles and quotes. */
function visibleText(story: ClientStory): string[] {
  return story.steps.flatMap((s) => {
    switch (s.type) {
      case "line":
        return [s.tl];
      case "missing_word":
        return [s.before, s.after];
      case "order":
        return s.tiles;
      case "match_speakers":
        return s.quotes;
      case "meaning":
        return [];
    }
  });
}

export type StartedStory = {
  attemptId: string;
  story: ClientStory;
  /** Normalised word → short English, for the words `story` shows. */
  glosses: Record<string, string>;
};

/** Start a read of a story: an attempt on its served version, and the story without answers. */
export async function startStory(userId: string, slug: string): Promise<StartedStory> {
  const { story, version, payload } = await openStory(userId, slug);
  const attempt = await db.storyAttempt.create({ data: { userId, versionId: version.id }, select: { id: true } });
  const client = toClientStory(payload, attempt.id);
  const glosses = storyGlossary(visibleText(client), await glossSources(story.unit.courseId));
  return { attemptId: attempt.id, story: client, glosses };
}

export type StoryFeedback = {
  correct: boolean;
  /** Speaker match only: the quotes matched to the wrong speaker; null otherwise. */
  wrongQuotes: string[] | null;
  /** The line a missing-word or order question hid, once it is answered right (with its words' glosses). */
  line: { tl: string; en: string; glosses: Record<string, string> } | null;
};

/** A read of the learner's own that is still going, with its version's payload. */
async function readInProgress(tx: Prisma.TransactionClient, userId: string, attemptId: string) {
  const attempt = await tx.storyAttempt.findFirst({
    where: { id: attemptId, userId },
    include: {
      version: { select: { payload: true, story: { select: { id: true, unit: { select: { courseId: true } } } } } },
    },
  });
  if (!attempt || attempt.status !== "IN_PROGRESS") throw new StoryError("not_in_progress", "This story is over.");
  const payload = safeParseStoryPayload(attempt.version.payload);
  if (!payload) throw new StoryError("not_found", "This story can't be read any more.");
  return { attempt, payload };
}

/**
 * Grade one answer to the question at `step`. `requestId` makes the call idempotent: a client retrying a
 * request whose response it never saw gets the original feedback back, not a second grade or mistake.
 */
export async function answerStory(
  userId: string,
  attemptId: string,
  step: number,
  answer: unknown,
  requestId?: string,
): Promise<StoryFeedback> {
  return db.$transaction(async (tx) => {
    await lockLearner(tx, userId);
    if (requestId) {
      const seen = await tx.storyAnswer.findFirst({
        where: { attemptId, requestId, attempt: { userId } },
        select: { step: true, feedback: true },
      });
      if (seen && seen.step !== step)
        throw new StoryError("invalid", "That request was already used for another question.");
      if (seen?.feedback) return seen.feedback as StoryFeedback;
    }
    const { attempt, payload } = await readInProgress(tx, userId, attemptId);
    const question = payload.steps[step];
    if (!question || question.type === "line") throw new StoryError("not_found", "That question isn't in this story.");
    const answered = await tx.storyAnswer.count({ where: { attemptId, step, correct: true } });
    if (answered) throw new StoryError("invalid", "That question is already answered.");

    const grade = gradeStoryAnswer(question, answer);
    const hidden = grade.correct ? revealedLine(question) : null;
    const line = hidden
      ? { ...hidden, glosses: storyGlossary([hidden.tl], await glossSources(attempt.version.story.unit.courseId)) }
      : null;
    const feedback: StoryFeedback = { correct: grade.correct, wrongQuotes: grade.wrongQuotes ?? null, line };
    if (!grade.correct)
      await tx.storyAttempt.update({ where: { id: attemptId }, data: { mistakes: { increment: 1 } } });
    await tx.storyAnswer.create({
      data: { attemptId, step, answer: answer ?? {}, correct: grade.correct, requestId, feedback },
    });
    return feedback;
  });
}

/** How a read compares with the best so far: more questions right on the first try, as a share. */
const better = (a: { correct: number; total: number }, b: { correct: number; total: number }) =>
  a.correct * b.total > b.correct * a.total;

/** Complete a read once every question is answered right; see the module header for what it pays. */
export async function completeStory(userId: string, attemptId: string, now = new Date()): Promise<LessonResult> {
  const result = await db.$transaction(async (tx): Promise<LessonResult> => {
    await lockLearner(tx, userId);
    const stored = await tx.storyAttempt.findFirst({
      where: { id: attemptId, userId },
      select: { status: true, result: true },
    });
    // A retry after a lost response: hand back the result stored when it first completed (no second award).
    if (stored?.status === "COMPLETED" && stored.result) return stored.result as LessonResult;
    const { attempt, payload } = await readInProgress(tx, userId, attemptId);
    const answers = await tx.storyAnswer.findMany({
      where: { attemptId },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      select: { step: true, correct: true },
    });
    if (unansweredQuestions(payload, answers).length)
      throw new StoryError("incomplete", "Some questions are not answered yet.");

    // Compare-and-swap so a double submit can't award XP twice.
    const flipped = await tx.storyAttempt.updateMany({
      where: { id: attemptId, status: "IN_PROGRESS" },
      data: { status: "COMPLETED", completedAt: now },
    });
    if (flipped.count !== 1) throw new StoryError("not_in_progress", "This story is over.");

    const learner = await tx.user.findUniqueOrThrow({ where: { id: userId } });
    const user = await settleStreakInTx(tx, learner, now);
    const storyId = attempt.version.story.id;
    const where = { userId_storyId: { userId, storyId } };
    const prior = await tx.storyProgress.findUnique({ where });
    const xp = xpForStory({ mistakes: attempt.mistakes, firstCompletion: !prior });
    const today = dayKey(now, user.timezone);
    const streak = applyLessonToStreak(user, today);

    const { bonus } = await recordXpEvents(tx, user, now, xp.total, "story");
    const earned = xp.total + bonus; // `xpAwarded` keeps the base; the bonus lives in its own XpEvent
    await tx.storyAttempt.update({ where: { id: attemptId }, data: { xpAwarded: xp.total } });
    const updated = await tx.user.update({
      where: { id: userId },
      data: {
        totalXp: { increment: earned },
        currentStreak: streak.currentStreak,
        longestStreak: streak.longestStreak,
        lastStreakDay: streak.lastStreakDay,
        ...(streak.extended ? { streakBrokenOn: null } : {}),
      },
    });
    // The one DailyActivity writer: it also stamps goalMet, which friend streaks and the monthly challenge read.
    const activity = await recordDailyActivity(tx, user, today, { xp: earned, lessons: 1 });

    const score = { correct: firstTryCorrect(payload, answers), total: questionSteps(payload).length };
    if (!prior) {
      await tx.storyProgress.create({
        data: {
          userId,
          storyId,
          firstCompletedAt: now,
          lastCompletedAt: now,
          bestCorrect: score.correct,
          bestTotal: score.total,
          xpAwarded: xp.total,
        },
      });
    } else {
      const best = better(score, { correct: prior.bestCorrect, total: prior.bestTotal });
      await tx.storyProgress.update({
        where,
        data: {
          timesCompleted: { increment: 1 },
          lastCompletedAt: now,
          xpAwarded: { increment: xp.total },
          ...(best ? { bestCorrect: score.correct, bestTotal: score.total } : {}),
        },
      });
    }

    // Stories pay no lesson gems, but a streak they extend can reach a milestone, which pays as it would.
    const paid = await paidKeys(
      tx,
      userId,
      STREAK_MILESTONES.map((m) => milestoneKey(m.days)),
    );
    const credits = milestoneCredits({ streak: streak.currentStreak, paidKeys: paid });
    const paidNow = await creditGems(tx, updated, today, credits);
    // Achievements read the rows written above (Storyteller counts StoryProgress), so they come last.
    const unlocks = await syncAchievementsInTx(tx, { id: userId, gems: paidNow.balance, timezone: user.timezone }, now);

    const before = activity.xp - earned;
    const fresh: LessonResult = {
      kind: "STORY",
      xp,
      boostBonus: bonus,
      mistakes: attempt.mistakes,
      streak: streak.currentStreak,
      streakExtended: streak.extended,
      todayXp: activity.xp,
      dailyGoalXp: user.dailyGoalXp,
      goalJustReached: before < user.dailyGoalXp && activity.xp >= user.dailyGoalXp,
      heartsRestored: 0,
      gems: {
        lines: paidNow.credited.map((c) => ({ label: c.label, amount: c.amount })),
        total: paidNow.credited.reduce((sum, c) => sum + c.amount, 0),
        balance: unlocks.balance,
        capped: false,
        repeat: false,
      },
      questsReady: await countQuestsReady(tx, updated, now),
      achievements: unlocks.unlocked,
    };
    // Stored so a retry whose response was lost replays this result instead of awarding again.
    await tx.storyAttempt.update({ where: { id: attemptId }, data: { result: fresh } });
    return fresh;
  });
  // As for lessons: the first XP of a league week seats the learner, in its own transaction after this one.
  await joinLeagueIfEarned(userId, now).catch((e) => console.error("league join failed", e));
  return result;
}
