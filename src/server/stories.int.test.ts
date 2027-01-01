/**
 * Integration tests for stories on the server: unlocking with the unit's first lesson, starting a read without
 * sending answers, grading with retries and request ids, and completing once: first-read XP, replay XP, the
 * streak and daily goal, progress, Storyteller, and a read that survives an edit of its story.
 */
import { beforeAll, describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import { parseStoryPayload, type StoryPayload, type StoryQuestion } from "@/lib/content/story-schema";
import { STORY_XP } from "@/lib/game/xp";
import { dayKey } from "@/lib/game/streak";
import { questionSteps } from "@/lib/game/stories";
import { correctStoryAnswer, wrongStoryAnswer } from "@/test/story-answers";
import { expectLedgerConsistent } from "@/test/ledger";
import { getFriendStreaks, inviteFriendStreak, respondToFriendStreak } from "./friend-streaks";
import { getMonthlyChallenge } from "./monthly";
import { answerStory, completeStory, listStories, startStory, StoryError } from "./stories";

const SLUG = "sa-bahay-ni-lola";
let payload: StoryPayload;
let firstLessonId: string;
let n = 0;

beforeAll(async () => {
  const story = await db.story.findFirstOrThrow({
    where: { slug: SLUG },
    include: { versions: { where: { status: "APPROVED" } }, unit: true },
  });
  payload = parseStoryPayload(story.versions[0].payload);
  const lesson = await db.lesson.findFirstOrThrow({
    where: { skill: { unitId: story.unitId } },
    orderBy: [{ skill: { order: "asc" } }, { order: "asc" }],
  });
  firstLessonId = lesson.id;
});

async function newLearner({
  unlocked = true,
  ...extra
}: { unlocked?: boolean; timezone?: string; dailyGoalXp?: number } = {}) {
  const tag = `stories${Date.now().toString(36)}${n++}`;
  const user = await db.user.create({
    data: { email: `${tag}@test.local`, name: "Reader", passwordHash: "x", username: tag, ...extra },
  });
  if (unlocked) await db.lessonProgress.create({ data: { userId: user.id, lessonId: firstLessonId } });
  return user;
}

const question = (step: number) => payload.steps[step] as StoryQuestion;

/** Answer every question right, after `wrong` wrong tries on the first one. */
async function readThrough(userId: string, attemptId: string, { wrong = 0 } = {}) {
  const [first] = questionSteps(payload);
  for (let i = 0; i < wrong; i++) await answerStory(userId, attemptId, first, wrongStoryAnswer(question(first)));
  for (const step of questionSteps(payload))
    await answerStory(userId, attemptId, step, correctStoryAnswer(question(step)));
}

describe("listStories", () => {
  it("locks a unit's story until its first lesson is complete, and says which lesson", async () => {
    const user = await newLearner({ unlocked: false });
    const units = await listStories(user.id);
    const item = units.flatMap((u) => u.stories).find((s) => s.slug === SLUG)!;
    expect(item).toMatchObject({ state: "locked", hint: expect.stringMatching(/^Finish “.+”, the first lesson of /) });
    await db.lessonProgress.create({ data: { userId: user.id, lessonId: firstLessonId } });
    const after = (await listStories(user.id)).flatMap((u) => u.stories).find((s) => s.slug === SLUG)!;
    expect(after).toMatchObject({ state: "open", hint: null, best: null });
  });

  it("lists the shipped stories by unit, in course order", async () => {
    const user = await newLearner();
    const units = (await listStories(user.id)).filter((u) => !u.stories.some((s) => s.slug.startsWith("test-")));
    expect(units.map((u) => u.stories.map((s) => s.slug))).toEqual([
      ["sa-bahay-ni-lola"],
      ["sa-bundok-tayo"],
      ["sa-jeep"],
      ["mangga-sa-palengke"],
    ]);
  });
});

describe("startStory", () => {
  it("refuses a locked or unknown story", async () => {
    const user = await newLearner({ unlocked: false });
    await expect(startStory(user.id, SLUG)).rejects.toMatchObject({ code: "locked" });
    await expect(startStory(user.id, "no-such-story")).rejects.toBeInstanceOf(StoryError);
  });

  it("sends the story without answers or hidden lines, with glosses for what shows", async () => {
    const user = await newLearner();
    const started = await startStory(user.id, SLUG);
    const json = JSON.stringify(started);
    expect(json).not.toMatch(/"(answer|blank|alternates|distractors)"\s*:/);
    expect(json).not.toContain("Gatas po, Lola. Salamat po!");
    expect(started.glosses).toMatchObject({ salamat: "thank you", po: expect.any(String) });
    expect(started.story.steps).toHaveLength(payload.steps.length);
  });
});

describe("answerStory", () => {
  it("grades, lets a wrong answer be retried, and replays a repeated request", async () => {
    const user = await newLearner();
    const { attemptId } = await startStory(user.id, SLUG);
    const step = payload.steps.findIndex((s) => s.type === "missing_word");
    const wrong = await answerStory(user.id, attemptId, step, wrongStoryAnswer(question(step)), "req-1");
    expect(wrong).toEqual({ correct: false, wrongQuotes: null, line: null });
    expect(await answerStory(user.id, attemptId, step, correctStoryAnswer(question(step)), "req-1")).toEqual(wrong);
    expect((await db.storyAttempt.findUniqueOrThrow({ where: { id: attemptId } })).mistakes).toBe(1);

    const right = await answerStory(user.id, attemptId, step, correctStoryAnswer(question(step)), "req-2");
    expect(right).toMatchObject({
      correct: true,
      line: { tl: "Gatas po, Lola. Salamat po!", glosses: expect.any(Object) },
    });
    await expect(answerStory(user.id, attemptId, step, correctStoryAnswer(question(step)))).rejects.toMatchObject({
      code: "invalid",
    });
  });

  it("refuses a step that is not a question, and another learner's read", async () => {
    const user = await newLearner();
    const other = await newLearner();
    const { attemptId } = await startStory(user.id, SLUG);
    await expect(answerStory(user.id, attemptId, 0, { choice: "x" })).rejects.toMatchObject({ code: "not_found" });
    const step = questionSteps(payload)[0];
    await expect(answerStory(other.id, attemptId, step, correctStoryAnswer(question(step)))).rejects.toMatchObject({
      code: "not_in_progress",
    });
  });
});

describe("completeStory", () => {
  it("needs every question answered right", async () => {
    const user = await newLearner();
    const { attemptId } = await startStory(user.id, SLUG);
    await expect(completeStory(user.id, attemptId)).rejects.toMatchObject({ code: "incomplete" });
  });

  it("pays first-read XP once, counts for the streak and daily goal, and replays the stored result", async () => {
    const user = await newLearner();
    const now = new Date();
    const { attemptId } = await startStory(user.id, SLUG);
    await readThrough(user.id, attemptId, { wrong: 2 });
    const result = await completeStory(user.id, attemptId, now);
    expect(result).toMatchObject({
      kind: "STORY",
      mistakes: 2,
      xp: { total: STORY_XP.base + STORY_XP.firstTime },
      streak: 1,
      streakExtended: true,
      todayXp: STORY_XP.base + STORY_XP.firstTime,
      heartsRestored: 0,
    });
    expect(result.achievements.map((a) => `${a.key}:${a.tier}`)).toContain("storyteller:1");
    expect(await completeStory(user.id, attemptId, now)).toEqual(result);

    const fresh = await db.user.findUniqueOrThrow({ where: { id: user.id } });
    expect(fresh).toMatchObject({ totalXp: 15, currentStreak: 1, lastStreakDay: dayKey(now, fresh.timezone) });
    const story = await db.story.findFirstOrThrow({ where: { slug: SLUG } });
    const progress = await db.storyProgress.findUniqueOrThrow({
      where: { userId_storyId: { userId: user.id, storyId: story.id } },
    });
    const questions = questionSteps(payload).length;
    expect(progress).toMatchObject({
      timesCompleted: 1,
      bestCorrect: questions - 1,
      bestTotal: questions,
      xpAwarded: 15,
    });
    expect(await db.xpEvent.count({ where: { userId: user.id, reason: "story" } })).toBe(1);
    await expectLedgerConsistent(user.id);
  });

  it("pays a replay the replay amount and keeps the best score", async () => {
    const user = await newLearner();
    const first = await startStory(user.id, SLUG);
    await readThrough(user.id, first.attemptId);
    expect((await completeStory(user.id, first.attemptId)).xp.total).toBe(
      STORY_XP.base + STORY_XP.perfect + STORY_XP.firstTime,
    );
    const again = await startStory(user.id, SLUG);
    await readThrough(user.id, again.attemptId, { wrong: 1 });
    expect((await completeStory(user.id, again.attemptId)).xp).toEqual({
      total: STORY_XP.replay,
      breakdown: [{ label: "Story replay", amount: STORY_XP.replay }],
    });
    const progress = await db.storyProgress.findFirstOrThrow({ where: { userId: user.id } });
    const questions = questionSteps(payload).length;
    expect(progress).toMatchObject({ timesCompleted: 2, bestCorrect: questions, xpAwarded: 25 });
    const listed = (await listStories(user.id)).flatMap((u) => u.stories).find((s) => s.slug === SLUG)!;
    expect(listed).toMatchObject({ state: "completed", best: { correct: questions, total: questions } });
  });

  it("pays the first read once when two reads of an unread story finish together", async () => {
    const user = await newLearner();
    const [one, two] = [await startStory(user.id, SLUG), await startStory(user.id, SLUG)];
    await readThrough(user.id, one.attemptId);
    await readThrough(user.id, two.attemptId);
    const results = await Promise.all([completeStory(user.id, one.attemptId), completeStory(user.id, two.attemptId)]);
    const first = STORY_XP.base + STORY_XP.perfect + STORY_XP.firstTime;
    expect(results.map((r) => r.xp.total).sort((a, b) => a - b)).toEqual([STORY_XP.replay, first]);
    expect(await db.storyProgress.findFirstOrThrow({ where: { userId: user.id } })).toMatchObject({
      timesCompleted: 2,
      xpAwarded: first + STORY_XP.replay,
    });
  });

  it("pays a read of the story's new version the replay amount, not the first read again", async () => {
    const user = await newLearner();
    const v1 = await startStory(user.id, SLUG);
    await readThrough(user.id, v1.attemptId);
    await completeStory(user.id, v1.attemptId);
    const story = await db.story.findFirstOrThrow({ where: { slug: SLUG }, include: { versions: true } });
    const served = story.versions.find((v) => v.status === "APPROVED")!;
    await db.$transaction([
      db.storyVersion.update({ where: { id: served.id }, data: { status: "RETIRED" } }),
      db.storyVersion.create({ data: { storyId: story.id, payload: served.payload ?? {}, reviewNote: "edit" } }),
    ]);
    try {
      const v2 = await startStory(user.id, SLUG);
      const read = await db.storyAttempt.findUniqueOrThrow({ where: { id: v2.attemptId } });
      expect(read.versionId).not.toBe(served.id);
      await readThrough(user.id, v2.attemptId);
      expect((await completeStory(user.id, v2.attemptId)).xp.total).toBe(STORY_XP.replay);
    } finally {
      await db.storyAttempt.deleteMany({ where: { version: { storyId: story.id, reviewNote: "edit" } } });
      await db.storyVersion.deleteMany({ where: { storyId: story.id, reviewNote: "edit" } });
      await db.storyVersion.update({ where: { id: served.id }, data: { status: "APPROVED" } });
    }
  });

  it("finishes a read whose story was edited mid-way, against the version it started", async () => {
    const user = await newLearner();
    const { attemptId } = await startStory(user.id, SLUG);
    const story = await db.story.findFirstOrThrow({ where: { slug: SLUG }, include: { versions: true } });
    const served = story.versions.find((v) => v.status === "APPROVED")!;
    await db.$transaction([
      db.storyVersion.update({ where: { id: served.id }, data: { status: "RETIRED" } }),
      db.storyVersion.create({ data: { storyId: story.id, payload: served.payload ?? {}, reviewNote: "edit" } }),
    ]);
    try {
      await readThrough(user.id, attemptId);
      expect((await completeStory(user.id, attemptId)).kind).toBe("STORY");
    } finally {
      await db.storyVersion.deleteMany({ where: { storyId: story.id, reviewNote: "edit" } });
      await db.storyVersion.update({ where: { id: served.id }, data: { status: "APPROVED" } });
    }
  });
});

describe("a finished story counts like a lesson for monthly challenges and friend streaks", () => {
  const TZ = "Asia/Manila";

  /** Read the Unit 1 story to the end at `now`, every answer right: a first read, 20 XP. */
  async function readAt(userId: string, now: Date) {
    const { attemptId } = await startStory(userId, SLUG);
    await readThrough(userId, attemptId);
    return completeStory(userId, attemptId, now);
  }

  it("adds its XP to a monthly XP challenge", async () => {
    const user = await newLearner({ timezone: TZ });
    const january = new Date("2027-01-20T12:00:00Z"); // January runs the XP challenge
    expect(await getMonthlyChallenge(user, january)).toMatchObject({ key: "monthly_xp", progress: 0 });
    const result = await readAt(user.id, january);
    expect(await getMonthlyChallenge(user, january)).toMatchObject({ key: "monthly_xp", progress: result.todayXp });
  });

  it("counts as a session for a monthly sessions challenge", async () => {
    const user = await newLearner({ timezone: TZ });
    const february = new Date("2027-02-10T12:00:00Z"); // February runs the sessions challenge
    await readAt(user.id, february);
    expect(await getMonthlyChallenge(user, february)).toMatchObject({ key: "monthly_sessions", progress: 1 });
  });

  it("reaches the daily goal a friend streak needs, stamping the day", async () => {
    const now = new Date("2027-01-01T04:00:00Z"); // noon in Manila
    const [a, b] = [await newLearner({ timezone: TZ, dailyGoalXp: 20 }), await newLearner({ timezone: TZ })];
    await db.follow.createMany({
      data: [
        { followerId: a.id, followeeId: b.id },
        { followerId: b.id, followeeId: a.id },
      ],
    });
    expect(await inviteFriendStreak(a.id, b.username!, now)).toEqual({ ok: true, status: "invited" });
    const invite = (await getFriendStreaks(b.id, now)).incoming[0]!;
    expect(await respondToFriendStreak(b.id, invite.id, true, now)).toEqual({ ok: true });
    await db.dailyActivity.create({ data: { userId: b.id, day: "2027-01-01", xp: 30, lessons: 1, goalMet: true } });

    await readAt(a.id, now);
    expect(
      await db.dailyActivity.findUniqueOrThrow({ where: { userId_day: { userId: a.id, day: "2027-01-01" } } }),
    ).toMatchObject({ xp: 20, lessons: 1, goalMet: true });
    // Both friends reached their goal on 1 January, so the day counts and the streak waits for 2 January.
    const streak = (await getFriendStreaks(a.id, now)).active.find((s) => s.id === invite.id);
    expect(streak).toMatchObject({ length: 1, day: "2027-01-02", today: "2027-01-01", youToday: true });
  });
});
