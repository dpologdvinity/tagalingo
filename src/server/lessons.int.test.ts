import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import { parseExercise, type ExerciseType, type ParsedExercise } from "@/lib/content/schema";
import { gradeAnswer } from "@/lib/game/grading";
import { correctAnswer, wrongAnswer } from "@/test/answers";
import type { User } from "@/generated/prisma/client";
import { completeAttempt, getLessonInfo, startAttempt, startPractice, submitAnswer } from "./lessons";
import { getPathForUser } from "./course";
import { getWeeklyLeaderboard } from "./leaderboard";
import { GEM_RULES, STREAK_MILESTONES } from "@/lib/game/gems";
import { dayKey, dayKeyDaysAgo } from "@/lib/game/streak";
import { unlockAllAchievementsSilently } from "@/test/achievements";
import { expectLedgerConsistent } from "@/test/ledger";
import { settleStreakFreezes } from "./streak";

async function lessonExercises(lessonId: string) {
  const rows = await db.exercise.findMany({ where: { lessonId, status: "APPROVED" }, orderBy: { order: "asc" } });
  return rows.map((r) => ({ id: r.id, ex: parseExercise(r.type as ExerciseType, r.payload) }));
}

async function firstLessons() {
  const lessons = await db.lesson.findMany({
    orderBy: [{ skill: { unit: { order: "asc" } } }, { skill: { order: "asc" } }, { order: "asc" }],
    take: 3,
  });
  return lessons;
}

/** One valid exercise of every type, to check the answer helpers above against the real grader. */
const SAMPLES: ParsedExercise[] = (
  [
    ["select_translation", { prompt: "kain", promptLang: "tl", options: ["eat", "drink", "run"], answerIndex: 0 }],
    ["word_bank", { prompt: "I eat.", promptLang: "en", answer: ["kumakain", "ako"], distractors: ["siya"] }],
    [
      "match_pairs",
      {
        pairs: [
          { tl: "kain", en: "eat" },
          { tl: "inom", en: "drink" },
          { tl: "tulog", en: "sleep" },
        ],
      },
    ],
    ["fill_blank", { sentence: "___ ako.", translation: "I ate.", options: ["kumain", "kakain"], answerIndex: 0 }],
    ["type_translation", { prompt: "kain", promptLang: "tl", answers: ["eat"] }],
    ["listen_select", { audio: "kain", options: ["eat", "drink", "run"], answerIndex: 0 }],
    ["speak", { text: "Kumain ako.", translation: "I ate." }],
    [
      "dialogue",
      {
        lines: [{ speaker: "A", tl: "Kumusta?", en: "How are you?" }],
        options: ["Mabuti.", "Salamat."],
        answerIndex: 0,
        replyEn: "Fine.",
      },
    ],
    [
      "conjugate",
      {
        sentence: "___ ako.",
        translation: "I ate.",
        root: "kain",
        affix: "um",
        form: "completed",
        answers: ["kumain"],
      },
    ],
    ["find_root", { word: "kumain", mode: "choice", options: ["kain", "inom"], root: "kain", hint: "Drop the affix." }],
    ["find_root", { word: "kumain", mode: "type", root: "kain", hint: "Drop the affix." }],
    [
      "transform",
      {
        source: "Kumain ako.",
        sourceEn: "I ate.",
        instruction: "Future.",
        mode: "build",
        answers: [["kakain", "ako"]],
        distractors: [],
      },
    ],
    [
      "transform",
      {
        source: "Kumain ako.",
        sourceEn: "I ate.",
        instruction: "Future.",
        mode: "type",
        answers: [["kakain", "ako"]],
        distractors: [],
      },
    ],
    [
      "paradigm",
      {
        root: "kain",
        affix: "um",
        en: "eat",
        cells: [
          { form: "completed", value: "kumain", hidden: true },
          { form: "contemplated", value: "kakain", hidden: false },
        ],
        distractors: [],
      },
    ],
  ] as [ExerciseType, unknown][]
).map(([type, payload]) => parseExercise(type, payload));

let user: User;
let n = 0;

beforeEach(async () => {
  user = await db.user.create({
    data: {
      email: `learner${Date.now()}-${n++}@test.local`,
      name: "Test Learner",
      passwordHash: "x",
      timezone: "Asia/Manila",
    },
  });
});

afterAll(async () => {
  await db.$disconnect();
});

async function playPerfect(lessonId: string, u: User = user) {
  const { attemptId } = await startAttempt(u, lessonId);
  for (const { id, ex } of await lessonExercises(lessonId)) await submitAnswer(u.id, attemptId, id, correctAnswer(ex));
  return { attemptId, result: await completeAttempt(u.id, attemptId) };
}

describe("answer helpers", () => {
  it("cover every exercise type: correctAnswer grades right, wrongAnswer grades wrong", () => {
    expect(new Set(SAMPLES.map((e) => e.type)).size).toBe(12);
    for (const ex of SAMPLES) {
      const label = `${ex.type} ${JSON.stringify(ex.payload)}`;
      expect(gradeAnswer(ex, correctAnswer(ex)).correct, label).toBe(true);
      const wrong = gradeAnswer(ex, wrongAnswer(ex));
      expect(wrong.correct, label).toBe(false);
      expect(wrong.skipped, label).toBeFalsy();
    }
  });
});

describe("lesson loop", () => {
  it("only lets a new learner start the very first lesson", async () => {
    const [first, second] = await firstLessons();
    await expect(getLessonInfo(user.id, first.id)).resolves.toMatchObject({ id: first.id });
    await expect(startAttempt(user, second.id)).rejects.toMatchObject({ code: "locked" });
  });

  it("serves a full lesson of exercises without answers", async () => {
    const [first] = await firstLessons();
    const { exercises } = await startAttempt(user, first.id);
    expect(exercises.length).toBeGreaterThanOrEqual(8);
    expect(JSON.stringify(exercises)).not.toMatch(/answerIndex|"answers"|distractors/);
  });

  it("awards XP, starts a streak and unlocks the next lesson after a perfect run", async () => {
    const [first, second] = await firstLessons();
    const { result } = await playPerfect(first.id);
    expect(result.xp.total).toBe(20); // base 10 + perfect 5 + first time 5
    expect(result).toMatchObject({ streak: 1, streakExtended: true, mistakes: 0, todayXp: 20 });

    const fresh = await db.user.findUniqueOrThrow({ where: { id: user.id } });
    expect(fresh.totalXp).toBe(20);
    const path = await getPathForUser(user.id);
    const lessons = path!.units[0].skills[0].lessons;
    expect(lessons.find((l) => l.id === first.id)?.state).toBe("complete");
    expect(lessons.find((l) => l.id === second.id)?.state).toBe("active");
  });

  it("charges a heart for a wrong answer and drops the perfect bonus", async () => {
    const [first] = await firstLessons();
    const { attemptId } = await startAttempt(user, first.id);
    const exercises = await lessonExercises(first.id);
    const target = exercises.find((e) => e.ex.type !== "match_pairs")!;
    const feedback = await submitAnswer(user.id, attemptId, target.id, wrongAnswer(target.ex));
    expect(feedback).toMatchObject({ correct: false, hearts: 4, outOfHearts: false });
    expect(feedback.nextHeartAt).not.toBeNull();

    for (const { id, ex } of exercises) await submitAnswer(user.id, attemptId, id, correctAnswer(ex));
    const result = await completeAttempt(user.id, attemptId);
    expect(result.xp.total).toBe(15); // base + first time, no perfect bonus
    expect(result.mistakes).toBe(1);
  });

  it("does not charge hearts for match-pairs", async () => {
    const [first] = await firstLessons();
    const { attemptId } = await startAttempt(user, first.id);
    const mp = (await lessonExercises(first.id)).find((e) => e.ex.type === "match_pairs")!;
    const feedback = await submitAnswer(user.id, attemptId, mp.id, {});
    expect(feedback).toMatchObject({ correct: false, hearts: 5 });
  });

  it("refuses to complete until every exercise is answered correctly", async () => {
    const [first] = await firstLessons();
    const { attemptId } = await startAttempt(user, first.id);
    const [one] = await lessonExercises(first.id);
    await submitAnswer(user.id, attemptId, one.id, correctAnswer(one.ex));
    await expect(completeAttempt(user.id, attemptId)).rejects.toMatchObject({ code: "incomplete" });
  });

  it("awards XP only once even if completion is submitted twice", async () => {
    const [first] = await firstLessons();
    const { attemptId, result } = await playPerfect(first.id);
    // A retry after a dropped response gets the stored result back instead of an error or a second award.
    expect(await completeAttempt(user.id, attemptId)).toEqual(result);
    await expectLedgerConsistent(user.id);
    expect((await db.user.findUniqueOrThrow({ where: { id: user.id } })).totalXp).toBe(20);
    expect(await db.xpEvent.count({ where: { userId: user.id } })).toBe(1);
  });

  it("replays a completion only to its owner", async () => {
    const [first] = await firstLessons();
    const { attemptId } = await playPerfect(first.id);
    const other = await db.user.create({
      data: { email: `other${Date.now()}@test.local`, name: "Other", passwordHash: "x", timezone: "Asia/Manila" },
    });
    await expect(completeAttempt(other.id, attemptId)).rejects.toMatchObject({ code: "not_in_progress" });
  });

  it("grades a retried answer once: same request id replays the feedback and charges one heart", async () => {
    const [first] = await firstLessons();
    const { attemptId } = await startAttempt(user, first.id);
    const target = (await lessonExercises(first.id)).find((e) => e.ex.type !== "match_pairs")!;
    const wrong = wrongAnswer(target.ex);
    const a = await submitAnswer(user.id, attemptId, target.id, wrong, new Date(), "req-1");
    const b = await submitAnswer(user.id, attemptId, target.id, wrong, new Date(), "req-1");
    expect(b).toEqual(a);
    expect(a).toMatchObject({ correct: false, hearts: 4 });
    expect(await db.attemptAnswer.count({ where: { attemptId } })).toBe(1);
    expect((await db.user.findUniqueOrThrow({ where: { id: user.id } })).hearts).toBe(4);
    expect((await db.lessonAttempt.findUniqueOrThrow({ where: { id: attemptId } })).mistakes).toBe(1);
    // A new request id is a new try and is graded again.
    await submitAnswer(user.id, attemptId, target.id, wrong, new Date(), "req-2");
    expect(await db.attemptAnswer.count({ where: { attemptId } })).toBe(2);
  });

  it("refuses a request id reused for a different exercise with a typed error", async () => {
    const [first] = await firstLessons();
    const { attemptId } = await startAttempt(user, first.id);
    const [one, two] = (await lessonExercises(first.id)).filter((e) => e.ex.type !== "match_pairs");
    await submitAnswer(user.id, attemptId, one.id, correctAnswer(one.ex), new Date(), "req-1");
    await expect(
      submitAnswer(user.id, attemptId, two.id, correctAnswer(two.ex), new Date(), "req-1"),
    ).rejects.toMatchObject({ code: "invalid" });
    expect(await db.attemptAnswer.count({ where: { attemptId } })).toBe(1);
  });

  it("replays the feedback of the answer that failed the attempt", async () => {
    const [first] = await firstLessons();
    await db.user.update({ where: { id: user.id }, data: { hearts: 1 } });
    const { attemptId } = await startAttempt(user, first.id);
    const target = (await lessonExercises(first.id)).find((e) => e.ex.type !== "match_pairs")!;
    const a = await submitAnswer(user.id, attemptId, target.id, wrongAnswer(target.ex), new Date(), "req-1");
    expect(a.outOfHearts).toBe(true);
    expect(await submitAnswer(user.id, attemptId, target.id, wrongAnswer(target.ex), new Date(), "req-1")).toEqual(a);
  });

  it("fails the attempt when the last heart is lost and blocks new lessons", async () => {
    await db.user.update({ where: { id: user.id }, data: { hearts: 1, heartsUpdatedAt: new Date() } });
    const u = await db.user.findUniqueOrThrow({ where: { id: user.id } });
    const [first] = await firstLessons();
    const { attemptId } = await startAttempt(u, first.id);
    const target = (await lessonExercises(first.id)).find((e) => e.ex.type !== "match_pairs")!;
    const feedback = await submitAnswer(u.id, attemptId, target.id, wrongAnswer(target.ex));
    expect(feedback).toMatchObject({ hearts: 0, outOfHearts: true });
    expect((await db.lessonAttempt.findUniqueOrThrow({ where: { id: attemptId } })).status).toBe("FAILED");
    await expect(submitAnswer(u.id, attemptId, target.id, correctAnswer(target.ex))).rejects.toMatchObject({
      code: "not_in_progress",
    });
    const drained = await db.user.findUniqueOrThrow({ where: { id: user.id } });
    await expect(startAttempt(drained, first.id)).rejects.toMatchObject({ code: "no_hearts" });
  });

  it("rejects answers for another learner's attempt", async () => {
    const [first] = await firstLessons();
    const { attemptId } = await startAttempt(user, first.id);
    const intruder = await db.user.create({
      data: { email: `intruder${Date.now()}@test.local`, name: "X", passwordHash: "x" },
    });
    const [one] = await lessonExercises(first.id);
    await expect(submitAnswer(intruder.id, attemptId, one.id, correctAnswer(one.ex))).rejects.toMatchObject({
      code: "not_in_progress",
    });
  });
});

describe("concurrency and content changes", () => {
  it("charges every heart when wrong answers arrive at the same time", async () => {
    await db.user.update({ where: { id: user.id }, data: { hearts: 2, heartsUpdatedAt: new Date() } });
    const u = await db.user.findUniqueOrThrow({ where: { id: user.id } });
    const [first] = await firstLessons();
    const a = await startAttempt(u, first.id);
    const b = await startAttempt(u, first.id);
    const target = (await lessonExercises(first.id)).find((e) => e.ex.type !== "match_pairs")!;
    await Promise.all([
      submitAnswer(u.id, a.attemptId, target.id, wrongAnswer(target.ex)),
      submitAnswer(u.id, b.attemptId, target.id, wrongAnswer(target.ex)),
    ]);
    expect((await db.user.findUniqueOrThrow({ where: { id: user.id } })).hearts).toBe(0);
  });

  it("awards the first-time bonus once when two attempts finish at the same time", async () => {
    const [first] = await firstLessons();
    const attempts = [await startAttempt(user, first.id), await startAttempt(user, first.id)];
    for (const { attemptId } of attempts)
      for (const { id, ex } of await lessonExercises(first.id))
        await submitAnswer(user.id, attemptId, id, correctAnswer(ex));
    const results = await Promise.allSettled(attempts.map((a) => completeAttempt(user.id, a.attemptId)));
    expect(results.map((r) => r.status)).toEqual(["fulfilled", "fulfilled"]);
    // 20 (base + perfect + first time) + 15 (base + perfect)
    expect((await db.user.findUniqueOrThrow({ where: { id: user.id } })).totalXp).toBe(35);
  });

  it("lets a learner finish even if an exercise is approved while they're mid-lesson", async () => {
    const [first] = await firstLessons();
    const { attemptId } = await startAttempt(user, first.id);
    const original = await lessonExercises(first.id);
    const added = await db.exercise.create({
      data: {
        lessonId: first.id,
        order: 999,
        type: "type_translation",
        payload: { prompt: "salamat", promptLang: "tl", answers: ["thank you"] },
        status: "APPROVED",
        source: "HUMAN",
        reviewedAt: new Date(Date.now() + 1000),
      },
    });
    try {
      for (const { id, ex } of original) await submitAnswer(user.id, attemptId, id, correctAnswer(ex));
      await expect(completeAttempt(user.id, attemptId)).resolves.toMatchObject({ mistakes: 0 });
    } finally {
      await db.exercise.delete({ where: { id: added.id } });
    }
  });
});

describe("exercise snapshots", () => {
  it("returns exactly the exercises it will require, without answers", async () => {
    const [first] = await firstLessons();
    const started = await startAttempt(user, first.id);
    expect(started.exercises.map((e) => e.id)).toEqual((await lessonExercises(first.id)).map((e) => e.id));
    expect(JSON.stringify(started.exercises)).not.toMatch(/answerIndex|"answers"|distractors/);
  });

  it("rejects answers for exercises that weren't served in this attempt", async () => {
    const [first, second] = await firstLessons();
    const { attemptId } = await startAttempt(user, first.id);
    const [other] = await lessonExercises(second.id);
    await expect(submitAnswer(user.id, attemptId, other.id, correctAnswer(other.ex))).rejects.toMatchObject({
      code: "not_found",
    });
  });
});

describe("practice", () => {
  async function skillOf(lessonId: string) {
    return (await db.lesson.findUniqueOrThrow({ where: { id: lessonId }, include: { skill: true } })).skill;
  }

  it("needs at least one finished lesson in the skill", async () => {
    const [first] = await firstLessons();
    const skill = await skillOf(first.id);
    await expect(startPractice(user, { skillId: skill.id })).rejects.toMatchObject({ code: "locked" });
  });

  it("draws up to 10 exercises from finished lessons only", async () => {
    const [first, second] = await firstLessons();
    await playPerfect(first.id);
    const skill = await skillOf(first.id);
    const { exercises } = await startPractice(user, { skillId: skill.id });
    expect(exercises.length).toBeGreaterThan(0);
    expect(exercises.length).toBeLessThanOrEqual(10);
    const allowed = new Set((await lessonExercises(first.id)).map((e) => e.id));
    const secondIds = new Set((await lessonExercises(second.id)).map((e) => e.id));
    for (const e of exercises) {
      expect(allowed.has(e.id)).toBe(true);
      expect(secondIds.has(e.id)).toBe(false);
    }
  });

  it("schedules review from first answers, ignores unfinished sessions, and defers an exercise after recall", async () => {
    const [first] = await firstLessons();
    const [missed, known] = (await lessonExercises(first.id)).filter(({ ex }) => ex.type !== "speak");
    await db.lessonProgress.create({ data: { userId: user.id, lessonId: first.id } });
    const old = new Date(Date.now() - 2 * 86_400_000);
    const now = new Date();
    const completed = await db.lessonAttempt.create({
      data: { userId: user.id, lessonId: first.id, startedAt: old, completedAt: old, status: "COMPLETED" },
    });
    const unfinished = await db.lessonAttempt.create({ data: { userId: user.id, lessonId: first.id } });
    await db.attemptAnswer.createMany({
      data: [
        { attemptId: completed.id, exerciseId: missed.id, correct: false, answer: {}, createdAt: old },
        {
          attemptId: completed.id,
          exerciseId: missed.id,
          correct: true,
          answer: {},
          createdAt: new Date(old.getTime() + 1000),
        },
        { attemptId: completed.id, exerciseId: known.id, correct: true, answer: {}, createdAt: old },
        { attemptId: unfinished.id, exerciseId: missed.id, correct: true, answer: {}, createdAt: now },
      ],
    });

    const { attemptId, exercises } = await startPractice({ ...user, hearts: 0 }, { dueReview: true }, now);
    expect(exercises.map(({ id }) => id)).toEqual([missed.id]);
    await expect(submitAnswer(user.id, attemptId, missed.id, correctAnswer(missed.ex))).resolves.toMatchObject({
      correct: true,
    });
    await expect(completeAttempt(user.id, attemptId)).resolves.toMatchObject({ kind: "PRACTICE" });

    await expect(startPractice(user, { dueReview: true })).rejects.toMatchObject({ code: "review_caught_up" });
    const later = new Date(old.getTime() + 7 * 86_400_000 + 1000);
    expect((await startPractice(user, { dueReview: true }, later)).exercises.map(({ id }) => id)).toEqual([known.id]);
  });

  it("works with no hearts, never costs hearts, and wins one back", async () => {
    const [first] = await firstLessons();
    await playPerfect(first.id);
    await db.user.update({ where: { id: user.id }, data: { hearts: 0, heartsUpdatedAt: new Date() } });
    const drained = await db.user.findUniqueOrThrow({ where: { id: user.id } });
    const { attemptId, exercises } = await startPractice(drained, { skillId: (await skillOf(first.id)).id });

    const rows = await db.exercise.findMany({ where: { id: { in: exercises.map((e) => e.id) } } });
    const byId = new Map(rows.map((r) => [r.id, parseExercise(r.type as ExerciseType, r.payload)]));
    const firstGraded = exercises.find((e) => e.type !== "match_pairs" && e.type !== "speak")!;
    const miss = await submitAnswer(user.id, attemptId, firstGraded.id, wrongAnswer(byId.get(firstGraded.id)!));
    expect(miss).toMatchObject({ correct: false, hearts: 0, outOfHearts: false });

    for (const e of exercises) await submitAnswer(user.id, attemptId, e.id, correctAnswer(byId.get(e.id)!));
    const result = await completeAttempt(user.id, attemptId);
    expect(result.xp.total).toBe(5); // practice base, no perfect bonus after a miss
    expect(result.heartsRestored).toBe(1);
    expect((await db.user.findUniqueOrThrow({ where: { id: user.id } })).hearts).toBe(1);
  });

  it("can review a whole unit", async () => {
    const [first, second, third] = await firstLessons();
    await playPerfect(first.id);
    await playPerfect(second.id);
    await playPerfect(third.id);
    const unitId = (await db.skill.findUniqueOrThrow({ where: { id: (await skillOf(third.id)).id } })).unitId;
    const { exercises } = await startPractice(user, { unitId });
    expect(exercises.length).toBe(10);
  });
});

describe("v1.1 rules", () => {
  it("doesn't count a failed speaking attempt as a mistake (skipping wouldn't be)", async () => {
    const [first] = await firstLessons();
    const { attemptId, exercises } = await startAttempt(user, first.id);
    const speak = exercises.find((e) => e.type === "speak");
    expect(speak).toBeDefined();
    const feedback = await submitAnswer(user.id, attemptId, speak!.id, { transcript: "zzz" });
    expect(feedback).toMatchObject({ correct: false, hearts: 5 });
    expect((await db.lessonAttempt.findUniqueOrThrow({ where: { id: attemptId } })).mistakes).toBe(0);
  });

  it("still completes attempts started before exercise snapshots existed", async () => {
    const [first] = await firstLessons();
    const legacy = await db.lessonAttempt.create({
      data: { userId: user.id, lessonId: first.id, startedAt: new Date(Date.now() + 60_000) },
    });
    for (const { id, ex } of await lessonExercises(first.id))
      await submitAnswer(user.id, legacy.id, id, correctAnswer(ex));
    await expect(completeAttempt(user.id, legacy.id)).resolves.toMatchObject({ kind: "LESSON" });
  });

  it("unit practice only uses lessons the learner has finished", async () => {
    const [first] = await firstLessons();
    await playPerfect(first.id);
    const lesson = await db.lesson.findUniqueOrThrow({ where: { id: first.id }, include: { skill: true } });
    const { exercises } = await startPractice(user, { unitId: lesson.skill.unitId });
    const allowed = new Set((await lessonExercises(first.id)).map((e) => e.id));
    expect(exercises.every((e) => allowed.has(e.id))).toBe(true);
  });
});

describe("weekly leaderboard", () => {
  it("ranks learners by XP earned this week and includes the viewer", async () => {
    const [first] = await firstLessons();
    await playPerfect(first.id);
    const board = await getWeeklyLeaderboard(user.id);
    const me = board.rows.find((r) => r.isMe) ?? board.me;
    expect(me).toMatchObject({ xp: 20, name: "Test Learner" });
    const xps = board.rows.map((r) => r.xp);
    expect([...xps].sort((a, b) => b - a)).toEqual(xps);
  });
});

describe("grammar patterns", () => {
  const SLUG = "t-lessons-";
  let courseId: string;

  /** A pattern taught by `lessonId`, tagged on the given exercises. */
  async function pattern(name: string, lessonId: string, exerciseIds: string[] = [], order = 900) {
    const p = await db.grammarPattern.create({
      data: {
        courseId,
        slug: SLUG + name,
        order,
        title: `Pattern ${name}`,
        lessonId,
        card: {
          rule: `Rule ${name}`,
          examples: [
            ["a", "b"],
            ["c", "d"],
          ],
          notes: [],
          mistakes: [["kumain na", "Drop na."]],
        },
      },
    });
    await db.exercisePattern.createMany({ data: exerciseIds.map((exerciseId) => ({ exerciseId, patternId: p.id })) });
    return p;
  }

  const progressOf = (patternId: string) =>
    db.patternProgress.findUnique({ where: { userId_patternId: { userId: user.id, patternId } } });

  beforeAll(async () => {
    courseId = (await db.course.findFirstOrThrow()).id;
  });

  afterEach(async () => {
    await db.grammarPattern.deleteMany({ where: { slug: { startsWith: SLUG } } });
  });

  it.each([
    ["word_bank", { prompt: "I will eat.", promptLang: "en", answer: ["kakain", "ako"], distractors: ["kumain"] }],
    ["type_translation", { prompt: "I will eat.", promptLang: "en", answers: ["Kakain ako."] }],
    [
      "transform",
      {
        source: "Kumain ako.",
        sourceEn: "I ate.",
        instruction: "Make it future.",
        mode: "build",
        answers: [["kakain", "ako"]],
        distractors: ["kumain"],
      },
    ],
  ] as const)("explains the wrong verb form in a %s submission", async (type, payload) => {
    const [first] = await firstLessons();
    const exercise = await db.exercise.create({
      data: { lessonId: first.id, type, payload, order: 900, status: "APPROVED", source: "HUMAN" },
    });
    try {
      const { attemptId } = await startAttempt(user, first.id);
      const answer = type === "type_translation" ? { text: "Kumain ako." } : { tokens: ["kumain", "ako"] };
      await expect(submitAnswer(user.id, attemptId, exercise.id, answer)).resolves.toMatchObject({
        correct: false,
        explanation: expect.stringMatching(/kumain.*past.*kakain.*future/),
      });
      if (type === "type_translation") {
        await expect(submitAnswer(user.id, attemptId, exercise.id, { text: "Kukain ako." })).resolves.toMatchObject({
          correct: false,
          typo: false,
          explanation: expect.stringMatching(/repeat.*first syllable.*kakain/i),
        });
      }
    } finally {
      await db.exercise.delete({ where: { id: exercise.id } });
    }
  });

  it("grades a different real course word as wrong, not as a typo", async () => {
    const [first] = await firstLessons();
    const payload = { prompt: "They will eat.", promptLang: "en", answers: ["Kakain sila."] };
    const exercise = await db.exercise.create({
      data: { lessonId: first.id, type: "type_translation", payload, order: 900, status: "APPROVED", source: "HUMAN" },
    });
    try {
      const { attemptId } = await startAttempt(user, first.id);
      await expect(submitAnswer(user.id, attemptId, exercise.id, { text: "Kakain siya." })).resolves.toMatchObject({
        correct: false,
        typo: false,
      });
      await expect(submitAnswer(user.id, attemptId, exercise.id, { text: "Kakain silaa." })).resolves.toMatchObject({
        correct: true,
        typo: true,
      });
    } finally {
      await db.exercise.delete({ where: { id: exercise.id } });
    }
  });

  it("grades a Tagalog sentence when another approved verb table is malformed", async () => {
    const [first] = await firstLessons();
    const table = await db.verbTable.create({
      data: { courseId, root: "invalid-form-test", affix: "um", en: "test", forms: {}, status: "APPROVED" },
    });
    const payload = { prompt: "I will eat.", promptLang: "en", answers: ["Kakain ako."] };
    const exercise = await db.exercise.create({
      data: { lessonId: first.id, type: "type_translation", payload, order: 900, status: "APPROVED", source: "HUMAN" },
    });
    try {
      const { attemptId } = await startAttempt(user, first.id);
      await expect(submitAnswer(user.id, attemptId, exercise.id, { text: "Kumain ako." })).resolves.toMatchObject({
        correct: false,
        explanation: expect.stringMatching(/kumain.*past.*kakain.*future/),
      });
    } finally {
      await db.$transaction([
        db.exercise.delete({ where: { id: exercise.id } }),
        db.verbTable.delete({ where: { id: table.id } }),
      ]);
    }
  });

  it("returns card data for all tagged patterns, isNew only for unseen taught ones", async () => {
    const [first, second] = await firstLessons();
    const [e0, e1] = await lessonExercises(first.id);
    const taught = await pattern("a", first.id, [e0.id, e1.id], 900);
    const used = await pattern("b", second.id, [e0.id], 901);
    await pattern("untagged", first.id, [], 902);

    // The shipped lesson may carry real patterns and tags too; only this test's are checked.
    const ours = (slug: string) => slug.startsWith(SLUG);
    const started = await startAttempt(user, first.id);
    expect(started.cards.filter((c) => ours(c.slug))).toEqual([
      {
        slug: taught.slug,
        title: "Pattern a",
        card: expect.objectContaining({ title: "Pattern a", rule: "Rule a" }),
        isNew: true,
      },
      { slug: used.slug, title: "Pattern b", card: expect.objectContaining({ rule: "Rule b" }), isNew: false },
    ]);
    // The stored card has mistakes (grading uses them); the client's copy has none.
    for (const c of started.cards.filter((c) => ours(c.slug))) expect(c.card).not.toHaveProperty("mistakes");
    expect(started.exercisePatterns[e0.id].filter(ours)).toEqual([taught.slug, used.slug]);
    expect(started.exercisePatterns[e1.id].filter(ours)).toEqual([taught.slug]);

    await playPerfect(first.id);
    const again = await startAttempt(user, first.id);
    expect(again.cards.filter((c) => ours(c.slug)).map((c) => c.isNew)).toEqual([false, false]);
  });

  it("first answer only updates PatternProgress", async () => {
    const [first] = await firstLessons();
    const target = (await lessonExercises(first.id)).find((e) => e.ex.type !== "match_pairs" && e.ex.type !== "speak")!;
    const p = await pattern("a", first.id, [target.id]);
    const { attemptId } = await startAttempt(user, first.id);
    await submitAnswer(user.id, attemptId, target.id, wrongAnswer(target.ex));
    await submitAnswer(user.id, attemptId, target.id, correctAnswer(target.ex));
    expect(await progressOf(p.id)).toMatchObject({ attempts: 1, correct: 0, strength: 0, seenAt: null });
    expect((await progressOf(p.id))?.lastPracticedAt).not.toBeNull();
  });

  it("speak skips do not touch PatternProgress", async () => {
    const [first] = await firstLessons();
    const speak = (await lessonExercises(first.id)).find((e) => e.ex.type === "speak")!;
    const p = await pattern("a", first.id, [speak.id]);
    const { attemptId } = await startAttempt(user, first.id);
    await expect(submitAnswer(user.id, attemptId, speak.id, { skipped: true })).resolves.toMatchObject({
      skipped: true,
    });
    expect(await progressOf(p.id)).toBeNull();
  });

  it("counts the first real answer after a speak skip", async () => {
    const [first] = await firstLessons();
    const speak = (await lessonExercises(first.id)).find((e) => e.ex.type === "speak")!;
    const p = await pattern("a", first.id, [speak.id]);
    const { attemptId } = await startAttempt(user, first.id);
    await submitAnswer(user.id, attemptId, speak.id, { skipped: true });
    expect(await progressOf(p.id)).toBeNull();
    await submitAnswer(user.id, attemptId, speak.id, correctAnswer(speak.ex));
    await submitAnswer(user.id, attemptId, speak.id, correctAnswer(speak.ex));
    expect(await progressOf(p.id)).toMatchObject({ attempts: 1, correct: 1 });
  });

  it("decays stored strength before folding in a new answer", async () => {
    const [first] = await firstLessons();
    const target = (await lessonExercises(first.id)).find((e) => e.ex.type !== "match_pairs" && e.ex.type !== "speak")!;
    const p = await pattern("a", first.id, [target.id]);
    const now = new Date();
    await db.patternProgress.create({
      data: {
        userId: user.id,
        patternId: p.id,
        attempts: 3,
        correct: 3,
        strength: 0.8,
        lastPracticedAt: new Date(now.getTime() - 21 * 86_400_000), // one half-life: effective 0.4
      },
    });
    const { attemptId } = await startAttempt(user, first.id, now);
    await submitAnswer(user.id, attemptId, target.id, correctAnswer(target.ex), now);
    const after = await progressOf(p.id);
    expect(after).toMatchObject({ attempts: 4, correct: 4, lastPracticedAt: now });
    expect(after!.strength).toBeCloseTo(0.58, 5); // 0.4 + 0.3 × (1 − 0.4)
  });

  it("seenAt is set on lesson completion, not on start or quit", async () => {
    const [first, second] = await firstLessons();
    const [e0] = await lessonExercises(first.id);
    const taught = await pattern("a", first.id, [e0.id]);
    const used = await pattern("b", second.id, [e0.id], 901);

    const quit = await startAttempt(user, first.id);
    await submitAnswer(user.id, quit.attemptId, e0.id, correctAnswer(e0.ex));
    expect((await progressOf(taught.id))?.seenAt).toBeNull();

    await playPerfect(first.id);
    expect((await progressOf(taught.id))?.seenAt).toBeInstanceOf(Date);
    expect((await progressOf(used.id))?.seenAt ?? null).toBeNull();
  });

  it("conjugate feedback names the wrong form", async () => {
    const [first] = await firstLessons();
    // A made-up root, so the shipped kain/um table (if any) is neither used nor deleted.
    const forms = {
      infinitive: ["tgrkumain"],
      completed: ["tgrkumain"],
      incompleted: ["tgrkumakain"],
      contemplated: ["tgrkakain"],
    };
    await db.verbTable.upsert({
      where: { courseId_root_affix: { courseId, root: "tgrkain", affix: "um" } },
      create: { courseId, root: "tgrkain", affix: "um", en: "eat", forms, status: "APPROVED" },
      update: { forms, status: "APPROVED" },
    });
    const ex = await db.exercise.create({
      data: {
        lessonId: first.id,
        order: 998,
        type: "conjugate",
        payload: {
          sentence: "___ ako kahapon.",
          translation: "I ate yesterday.",
          root: "tgrkain",
          affix: "um",
          form: "completed",
          answers: ["tgrkumain"],
        },
        status: "APPROVED",
        source: "HUMAN",
      },
    });
    try {
      const { attemptId } = await startAttempt(user, first.id);
      const feedback = await submitAnswer(user.id, attemptId, ex.id, { text: "tgrkumakain" });
      expect(feedback).toMatchObject({
        correct: false,
        explanation: "That's the present form (tgrkumakain). The past is tgrkumain.",
        wrongCells: null,
      });
    } finally {
      await db.exercise.delete({ where: { id: ex.id } });
      await db.verbTable.deleteMany({ where: { courseId, root: "tgrkain", affix: "um" } });
    }
  });
});

describe("gems", () => {
  const TZ = "Asia/Manila";

  // These tests assert exact gem totals; achievements have their own tests (achievements.int.test.ts).
  beforeEach(() => unlockAllAchievementsSilently(user.id));

  const milestone = (days: number) => STREAK_MILESTONES.find((m) => m.days === days)!.gems;

  /** Answers everything correctly except one heart-costing exercise answered wrong first. */
  async function playFlawed(lessonId: string) {
    const { attemptId } = await startAttempt(await db.user.findUniqueOrThrow({ where: { id: user.id } }), lessonId);
    const exercises = await lessonExercises(lessonId);
    const target = exercises.find((e) => e.ex.type !== "match_pairs" && e.ex.type !== "speak")!;
    await submitAnswer(user.id, attemptId, target.id, wrongAnswer(target.ex));
    for (const { id, ex } of exercises) await submitAnswer(user.id, attemptId, id, correctAnswer(ex));
    return completeAttempt(user.id, attemptId);
  }

  const gemsOf = async () => (await db.user.findUniqueOrThrow({ where: { id: user.id } })).gems;

  it("a first completion pays the lesson credit, and a perfect one pays the bonus", async () => {
    const [first] = await firstLessons();
    const { result } = await playPerfect(first.id);
    expect(result.gems).toMatchObject({
      total: GEM_RULES.lesson + GEM_RULES.perfect,
      balance: GEM_RULES.lesson + GEM_RULES.perfect,
      capped: false,
      repeat: false,
    });
    expect(result.gems.lines.map((l) => l.amount)).toEqual([GEM_RULES.lesson, GEM_RULES.perfect]);
    expect(await gemsOf()).toBe(GEM_RULES.lesson + GEM_RULES.perfect);
    await expectLedgerConsistent(user.id);
  });

  it("a same-day replay pays no lesson gems and reports repeat", async () => {
    const [first] = await firstLessons();
    await playPerfect(first.id);
    const { result } = await playPerfect(first.id);
    expect(result.gems).toMatchObject({ total: 0, lines: [], repeat: true, capped: false });
    expect(await gemsOf()).toBe(GEM_RULES.lesson + GEM_RULES.perfect);
    await expectLedgerConsistent(user.id);
  });

  it("a perfect replay after a flawed run pays the perfect bonus once", async () => {
    const [first] = await firstLessons();
    const flawed = await playFlawed(first.id);
    expect(flawed.gems.total).toBe(GEM_RULES.lesson);
    const perfect = (await playPerfect(first.id)).result;
    expect(perfect.gems).toMatchObject({ total: GEM_RULES.perfect, repeat: true });
    expect((await playPerfect(first.id)).result.gems.total).toBe(0);
    expect(await gemsOf()).toBe(GEM_RULES.lesson + GEM_RULES.perfect);
    await expectLedgerConsistent(user.id);
  });

  it("the daily lesson cap trims the last credit", async () => {
    const today = dayKey(new Date(), TZ);
    const earned = GEM_RULES.lessonDailyCap - 3;
    await db.$transaction([
      db.user.update({ where: { id: user.id }, data: { gems: earned } }),
      db.gemTransaction.create({
        data: {
          userId: user.id,
          amount: earned,
          reason: "LESSON",
          sourceKey: `lesson:seed:${today}`,
          day: today,
          balanceAfter: earned,
        },
      }),
    ]);
    const [first] = await firstLessons();
    const { result } = await playPerfect(first.id);
    // 3 gems of room: the lesson credit is trimmed to fit and the perfect bonus is dropped.
    expect(result.gems).toMatchObject({ total: 3, capped: true, balance: GEM_RULES.lessonDailyCap });
    await expectLedgerConsistent(user.id);
  });

  it("practice pays no gems", async () => {
    const [first] = await firstLessons();
    await playPerfect(first.id);
    const skill = (await db.lesson.findUniqueOrThrow({ where: { id: first.id }, include: { skill: true } })).skill;
    const { attemptId, exercises } = await startPractice(user, { skillId: skill.id });
    const rows = await db.exercise.findMany({ where: { id: { in: exercises.map((e) => e.id) } } });
    const byId = new Map(rows.map((r) => [r.id, parseExercise(r.type as ExerciseType, r.payload)]));
    for (const e of exercises) await submitAnswer(user.id, attemptId, e.id, correctAnswer(byId.get(e.id)!));
    const result = await completeAttempt(user.id, attemptId);
    expect(result.gems).toMatchObject({ total: 0, lines: [], repeat: false, capped: false });
    expect(await gemsOf()).toBe(GEM_RULES.lesson + GEM_RULES.perfect);
    await expectLedgerConsistent(user.id);
  });

  it("a failed attempt pays no gems", async () => {
    await db.user.update({ where: { id: user.id }, data: { hearts: 1, heartsUpdatedAt: new Date() } });
    const u = await db.user.findUniqueOrThrow({ where: { id: user.id } });
    const [first] = await firstLessons();
    const { attemptId } = await startAttempt(u, first.id);
    const target = (await lessonExercises(first.id)).find((e) => e.ex.type !== "match_pairs" && e.ex.type !== "speak")!;
    await submitAnswer(u.id, attemptId, target.id, wrongAnswer(target.ex));
    await expect(completeAttempt(u.id, attemptId)).rejects.toMatchObject({ code: "not_in_progress" });
    expect(await db.gemTransaction.count({ where: { userId: user.id } })).toBe(0);
    expect(await gemsOf()).toBe(0);
    await expectLedgerConsistent(user.id);
  });

  it("a double completeAttempt credits once", async () => {
    const [first] = await firstLessons();
    const { attemptId } = await startAttempt(user, first.id);
    for (const { id, ex } of await lessonExercises(first.id))
      await submitAnswer(user.id, attemptId, id, correctAnswer(ex));
    const settled = await Promise.allSettled([
      completeAttempt(user.id, attemptId),
      completeAttempt(user.id, attemptId),
    ]);
    // The second call replays the first one's stored result; nothing is paid twice.
    const results = settled.map((r) => (r.status === "fulfilled" ? r.value : null));
    expect(results.every((r) => r !== null)).toBe(true);
    expect(results[1]).toEqual(results[0]);
    expect(await gemsOf()).toBe(GEM_RULES.lesson + GEM_RULES.perfect);
    await expectLedgerConsistent(user.id);
  });

  it("reaching a 7-day streak pays the milestone once", async () => {
    const now = new Date();
    await db.user.update({
      where: { id: user.id },
      data: { currentStreak: 6, longestStreak: 6, lastStreakDay: dayKeyDaysAgo(now, 1, TZ) },
    });
    const [first] = await firstLessons();
    const { result } = await playPerfect(first.id);
    expect(result.streak).toBe(7);
    expect(result.gems.lines.map((l) => l.amount)).toContain(milestone(7));
    expect(await db.gemTransaction.count({ where: { userId: user.id, sourceKey: "streak:7" } })).toBe(1);
    const again = (await playPerfect(first.id)).result;
    expect(again.gems.total).toBe(0);
    expect(await gemsOf()).toBe(GEM_RULES.lesson + GEM_RULES.perfect + milestone(7));
    await expectLedgerConsistent(user.id);
  });

  it("a learner already at 40 days collects the 7 and 30-day milestones once", async () => {
    await db.user.update({
      where: { id: user.id },
      data: { currentStreak: 39, longestStreak: 39, lastStreakDay: dayKeyDaysAgo(new Date(), 1, TZ) },
    });
    const [first] = await firstLessons();
    const { result } = await playPerfect(first.id);
    expect(result.streak).toBe(40);
    expect(result.gems.total).toBe(GEM_RULES.lesson + GEM_RULES.perfect + milestone(7) + milestone(30));
    await playPerfect(first.id);
    expect(await db.gemTransaction.count({ where: { userId: user.id, reason: "STREAK_MILESTONE" } })).toBe(2);
    await expectLedgerConsistent(user.id);
  });

  it("completion settles freezes first", async () => {
    await db.user.update({
      where: { id: user.id },
      data: { currentStreak: 10, longestStreak: 10, streakFreezes: 1, lastStreakDay: dayKeyDaysAgo(new Date(), 2, TZ) },
    });
    const [first] = await firstLessons();
    const { result } = await playPerfect(first.id);
    expect(result.streak).toBe(11);
    expect(await db.streakFreezeUse.count({ where: { userId: user.id } })).toBe(1);
    expect((await db.user.findUniqueOrThrow({ where: { id: user.id } })).streakFreezes).toBe(0);
    await expectLedgerConsistent(user.id);
  });

  it("a restarted streak clears the broken marker so a held freeze can bridge a later miss", async () => {
    const now = new Date();
    const today = dayKey(now, TZ);
    // The streak was judged broken on tomorrow (the learner has since moved west, so today is a day earlier).
    await db.user.update({
      where: { id: user.id },
      data: {
        currentStreak: 5,
        longestStreak: 5,
        lastStreakDay: dayKeyDaysAgo(now, 5, TZ),
        streakBrokenOn: dayKeyDaysAgo(now, -1, TZ),
        streakFreezes: 1,
      },
    });
    const [first] = await firstLessons();
    const { result } = await playPerfect(first.id);
    expect(result.streak).toBe(1);
    const restarted = await db.user.findUniqueOrThrow({ where: { id: user.id } });
    expect(restarted).toMatchObject({ lastStreakDay: today, streakBrokenOn: null, streakFreezes: 1 });

    // Missing tomorrow: two days on, one frozen day sits between the lesson and the next one.
    const later = new Date(now.getTime() + 2 * 86_400_000);
    const settled = await settleStreakFreezes(restarted, later);
    expect(settled).toMatchObject({ streakFreezes: 0, currentStreak: 1 });
    expect(await db.streakFreezeUse.count({ where: { userId: user.id } })).toBe(1);
    await expectLedgerConsistent(user.id);
  });

  it("a lesson that continues the streak clears an older broken marker", async () => {
    const now = new Date();
    // Judged broken on today's date, then the learner moved west so yesterday's streak is still alive.
    await db.user.update({
      where: { id: user.id },
      data: {
        currentStreak: 5,
        longestStreak: 5,
        lastStreakDay: dayKeyDaysAgo(now, 1, TZ),
        streakBrokenOn: dayKey(now, TZ),
        streakFreezes: 1,
      },
    });
    const [first] = await firstLessons();
    const { result } = await playPerfect(first.id);
    expect(result.streak).toBe(6);
    expect(await db.user.findUniqueOrThrow({ where: { id: user.id } })).toMatchObject({ streakBrokenOn: null });
  });
});
