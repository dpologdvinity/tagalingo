/**
 * Integration tests for Legendary runs against a real Postgres: when a run opens, what it serves (and
 * never sends), the mistake cap, the one-time XP under retries and races, what a pass writes through the
 * shared completion (activity, streak, achievements) and what a failed run leaves untouched, and the
 * Explain policy (refused during the run, allowed after it).
 */
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import { parseExercise, type ExerciseType } from "@/lib/content/schema";
import { isProduction, LEGENDARY_LENGTH, LEGENDARY_XP, PRODUCTION_SHARE } from "@/lib/game/legendary";
import { dayKey } from "@/lib/game/streak";
import { correctAnswer, wrongAnswer } from "@/test/answers";
import type { User } from "@/generated/prisma/client";
import { getPathForUser } from "./course";
import { explainAnswer } from "./explain";
import { startLegendary } from "./legendary";
import { completeAttempt, submitAnswer } from "./lessons";
import { getDayActivity } from "./quests";

let user: User;
let n = 0;

beforeEach(async () => {
  user = await db.user.create({
    data: { email: `legend${Date.now()}-${n++}@test.local`, name: "Test Learner", passwordHash: "x", timezone: "UTC" },
  });
});

afterAll(async () => {
  await db.$disconnect();
});

/** Unit 1 with its lessons in course order. */
async function unit1() {
  return db.unit.findFirstOrThrow({
    orderBy: { order: "asc" },
    include: { skills: { include: { lessons: { select: { id: true } } } } },
  });
}

/** Mark every lesson of Unit 1 played, which opens its Legendary run. */
async function finishUnit1(userId: string) {
  const unit = await unit1();
  const lessonIds = unit.skills.flatMap((s) => s.lessons.map((l) => l.id));
  await db.lessonProgress.createMany({ data: lessonIds.map((lessonId) => ({ userId, lessonId })) });
  return unit;
}

async function parsedOf(id: string) {
  const row = await db.exercise.findUniqueOrThrow({ where: { id } });
  return parseExercise(row.type as ExerciseType, row.payload);
}

/**
 * Play a run as the player does: wrong answers go to the back of the queue. `wrongFirst` answers that many
 * Checks wrongly before answering everything right. Returns every feedback in order.
 */
async function play(attemptId: string, exerciseIds: string[], wrongFirst = 0, now = new Date()) {
  const queue = [...exerciseIds];
  const feedback = [];
  let wrongLeft = wrongFirst;
  while (queue.length > 0) {
    const id = queue.shift()!;
    const parsed = await parsedOf(id);
    const wrong = wrongLeft > 0;
    const answer = wrong ? wrongAnswer(parsed) : correctAnswer(parsed);
    const f = await submitAnswer(user.id, attemptId, id, answer, now, crypto.randomUUID());
    feedback.push(f);
    if (f.outOfMistakes) break;
    if (wrong) {
      wrongLeft--;
      queue.push(id);
    }
  }
  return feedback;
}

describe("starting a run", () => {
  it("opens only once every lesson of the unit is finished", async () => {
    const unit = await unit1();
    await expect(startLegendary(user, unit.id)).rejects.toMatchObject({ code: "locked" });
    await finishUnit1(user.id);
    const started = await startLegendary(user, unit.id);
    expect(started.exercises).toHaveLength(LEGENDARY_LENGTH);
  });

  it("refuses a unit that doesn't exist", async () => {
    await expect(startLegendary(user, "no-such-unit")).rejects.toMatchObject({ code: "not_found" });
  });

  it("draws from the whole unit, leans towards production and never draws speaking or match pairs", async () => {
    const unit = await finishUnit1(user.id);
    const started = await startLegendary(user, unit.id);
    const attempt = await db.lessonAttempt.findUniqueOrThrow({ where: { id: started.attemptId } });
    expect(attempt).toMatchObject({ kind: "LEGENDARY", unitId: unit.id, status: "IN_PROGRESS" });
    expect(attempt.exerciseIds).toEqual(started.exercises.map((e) => e.id));
    const rows = await db.exercise.findMany({
      where: { id: { in: attempt.exerciseIds } },
      select: { type: true, payload: true, status: true, lesson: { select: { skill: { select: { unitId: true } } } } },
    });
    expect(rows).toHaveLength(LEGENDARY_LENGTH);
    for (const r of rows) {
      expect(r.status).toBe("APPROVED");
      expect(r.lesson.skill.unitId).toBe(unit.id);
      expect(["speak", "match_pairs"]).not.toContain(r.type);
    }
    const production = rows.filter((r) =>
      isProduction({ type: r.type as ExerciseType, mode: (r.payload as { mode?: string }).mode }),
    );
    expect(production).toHaveLength(Math.round(LEGENDARY_LENGTH * PRODUCTION_SHARE));
    // More than one skill of the unit is drawn on.
    const skills = await db.exercise.findMany({
      where: { id: { in: attempt.exerciseIds } },
      select: { lesson: { select: { skillId: true } } },
      distinct: ["lessonId"],
    });
    expect(new Set(skills.map((s) => s.lesson.skillId)).size).toBeGreaterThan(1);
  });

  it("sends no answers, no grammar cards and no pattern help", async () => {
    const unit = await finishUnit1(user.id);
    const started = await startLegendary(user, unit.id);
    expect(started.cards).toEqual([]);
    expect(started.exercisePatterns).toEqual({});
    const json = JSON.stringify(started.exercises);
    for (const secret of ['"answerIndex"', '"answers"', '"answer"', '"root"', '"hint"', '"mistakes"'])
      expect(json).not.toContain(secret);
  });

  it("needs no hearts", async () => {
    const unit = await finishUnit1(user.id);
    await db.user.update({ where: { id: user.id }, data: { hearts: 0, heartsUpdatedAt: new Date() } });
    const fresh = await db.user.findUniqueOrThrow({ where: { id: user.id } });
    await expect(startLegendary(fresh, unit.id)).resolves.toMatchObject({ exercises: expect.any(Array) });
  });

  it("abandons the learner's unfinished run of the same unit", async () => {
    const unit = await finishUnit1(user.id);
    const first = await startLegendary(user, unit.id);
    await startLegendary(user, unit.id);
    expect(await db.lessonAttempt.findUniqueOrThrow({ where: { id: first.attemptId } })).toMatchObject({
      status: "FAILED",
    });
  });
});

describe("the mistake cap", () => {
  it("survives three mistakes, counting down, costs no hearts and still passes", async () => {
    const unit = await finishUnit1(user.id);
    const started = await startLegendary(user, unit.id);
    const feedback = await play(
      started.attemptId,
      started.exercises.map((e) => e.id),
      3,
    );
    expect(feedback.slice(0, 3).map((f) => [f.correct, f.mistakesLeft])).toEqual([
      [false, 2],
      [false, 1],
      [false, 0],
    ]);
    expect(feedback.every((f) => !f.outOfMistakes)).toBe(true);
    const result = await completeAttempt(user.id, started.attemptId);
    expect(result).toMatchObject({ kind: "LEGENDARY", mistakes: 3, heartsRestored: 0 });
    expect(await db.user.findUniqueOrThrow({ where: { id: user.id } })).toMatchObject({ hearts: 5 });
  });

  it("ends the run on the fourth mistake and writes nothing", async () => {
    const unit = await finishUnit1(user.id);
    const started = await startLegendary(user, unit.id);
    const ids = started.exercises.map((e) => e.id);
    const feedback = await play(started.attemptId, ids, 4);
    expect(feedback).toHaveLength(4);
    expect(feedback.at(-1)).toMatchObject({ correct: false, mistakesLeft: 0, outOfMistakes: true });
    expect(await db.lessonAttempt.findUniqueOrThrow({ where: { id: started.attemptId } })).toMatchObject({
      status: "FAILED",
      mistakes: 4,
    });
    await expect(completeAttempt(user.id, started.attemptId)).rejects.toMatchObject({ code: "not_in_progress" });
    const parsed = await parsedOf(ids[4]);
    await expect(submitAnswer(user.id, started.attemptId, ids[4], correctAnswer(parsed))).rejects.toMatchObject({
      code: "not_in_progress",
    });
    expect(await db.unitLegendary.count({ where: { userId: user.id } })).toBe(0);
    expect(await db.user.findUniqueOrThrow({ where: { id: user.id } })).toMatchObject({ totalXp: 0, hearts: 5 });
    expect(await db.dailyActivity.count({ where: { userId: user.id } })).toBe(0);
  });

  it("ends the run exactly once when two wrong Checks race at the cap", async () => {
    const unit = await finishUnit1(user.id);
    const started = await startLegendary(user, unit.id);
    const ids = started.exercises.map((e) => e.id);
    // Three mistakes on the first exercise leave none to spare.
    for (let i = 0; i < 3; i++)
      await submitAnswer(
        user.id,
        started.attemptId,
        ids[0],
        wrongAnswer(await parsedOf(ids[0])),
        new Date(),
        crypto.randomUUID(),
      );
    const race = await Promise.allSettled(
      [ids[1], ids[2]].map(async (id) =>
        submitAnswer(user.id, started.attemptId, id, wrongAnswer(await parsedOf(id)), new Date(), crypto.randomUUID()),
      ),
    );
    const ended = race.filter((r) => r.status === "fulfilled" && r.value.outOfMistakes);
    const refused = race.filter((r) => r.status === "rejected" && r.reason?.code === "not_in_progress");
    expect(ended).toHaveLength(1);
    expect(refused).toHaveLength(1);
    expect(await db.lessonAttempt.findUniqueOrThrow({ where: { id: started.attemptId } })).toMatchObject({
      status: "FAILED",
      mistakes: 4,
    });
  });

  it("refuses to complete a run past the cap even if it was left in progress", async () => {
    const unit = await finishUnit1(user.id);
    const started = await startLegendary(user, unit.id);
    await play(
      started.attemptId,
      started.exercises.map((e) => e.id),
    );
    // Simulates a fail write that went missing: the run is live but has more mistakes than the cap allows.
    await db.lessonAttempt.update({ where: { id: started.attemptId }, data: { mistakes: 4 } });
    await expect(completeAttempt(user.id, started.attemptId)).rejects.toMatchObject({ code: "not_in_progress" });
    expect(await db.unitLegendary.count({ where: { userId: user.id } })).toBe(0);
  });

  it("counts a retried Check once", async () => {
    const unit = await finishUnit1(user.id);
    const started = await startLegendary(user, unit.id);
    const id = started.exercises[0].id;
    const wrong = wrongAnswer(await parsedOf(id));
    const requestId = crypto.randomUUID();
    const first = await submitAnswer(user.id, started.attemptId, id, wrong, new Date(), requestId);
    const again = await submitAnswer(user.id, started.attemptId, id, wrong, new Date(), requestId);
    expect(again).toEqual(first);
    expect(await db.lessonAttempt.findUniqueOrThrow({ where: { id: started.attemptId } })).toMatchObject({
      mistakes: 1,
    });
  });
});

describe("passing", () => {
  it("pays the Legendary XP once, makes the unit Legendary and counts as the day's activity", async () => {
    const unit = await finishUnit1(user.id);
    const now = new Date();
    const started = await startLegendary(user, unit.id, now);
    await play(
      started.attemptId,
      started.exercises.map((e) => e.id),
      0,
      now,
    );
    const result = await completeAttempt(user.id, started.attemptId, now);
    expect(result).toMatchObject({
      kind: "LEGENDARY",
      xp: { total: LEGENDARY_XP },
      legendary: { unitId: unit.id, firstPass: true },
      streak: 1,
      streakExtended: true,
      todayXp: LEGENDARY_XP,
      gems: { lines: [] },
    });
    expect(result.achievements.map((a) => `${a.key}:${a.tier}`)).toContain("legend:1");
    expect(await db.unitLegendary.count({ where: { userId: user.id, unitId: unit.id } })).toBe(1);
    expect(await db.user.findUniqueOrThrow({ where: { id: user.id } })).toMatchObject({
      totalXp: LEGENDARY_XP,
      currentStreak: 1,
    });
    expect(
      await db.dailyActivity.findUniqueOrThrow({
        where: { userId_day: { userId: user.id, day: dayKey(now, "UTC") } },
      }),
    ).toMatchObject({ xp: LEGENDARY_XP, lessons: 1, goalMet: true });
    expect(await db.xpEvent.findMany({ where: { userId: user.id }, select: { amount: true, reason: true } })).toEqual([
      { amount: LEGENDARY_XP, reason: "legendary" },
    ]);
    // A run is a session for quests, but not a lesson.
    expect(await getDayActivity(db, user, now)).toMatchObject({ sessions: 1, lessons: 0, xp: LEGENDARY_XP });

    // Passing again is a pass, but pays nothing more.
    const again = await startLegendary(user, unit.id, now);
    await play(
      again.attemptId,
      again.exercises.map((e) => e.id),
      0,
      now,
    );
    const second = await completeAttempt(user.id, again.attemptId, now);
    expect(second).toMatchObject({ xp: { total: 0 }, legendary: { firstPass: false }, achievements: [] });
    expect(await db.user.findUniqueOrThrow({ where: { id: user.id } })).toMatchObject({ totalXp: LEGENDARY_XP });
    expect(await db.unitLegendary.count({ where: { userId: user.id } })).toBe(1);
  });

  it("pays once when two completions of the same run race, and a retry replays the result", async () => {
    const unit = await finishUnit1(user.id);
    const started = await startLegendary(user, unit.id);
    await play(
      started.attemptId,
      started.exercises.map((e) => e.id),
    );
    const [a, b] = await Promise.all([
      completeAttempt(user.id, started.attemptId),
      completeAttempt(user.id, started.attemptId),
    ]);
    expect(a).toEqual(b);
    expect(await completeAttempt(user.id, started.attemptId)).toEqual(a);
    expect(await db.user.findUniqueOrThrow({ where: { id: user.id } })).toMatchObject({ totalXp: LEGENDARY_XP });
  });

  it("can't be completed before every exercise is answered right", async () => {
    const unit = await finishUnit1(user.id);
    const started = await startLegendary(user, unit.id);
    await expect(completeAttempt(user.id, started.attemptId)).rejects.toMatchObject({ code: "incomplete" });
  });

  it("still grades and completes after content:load retires an exercise mid-run", async () => {
    const unit = await finishUnit1(user.id);
    const started = await startLegendary(user, unit.id);
    const ids = started.exercises.map((e) => e.id);
    await db.exercise.update({ where: { id: ids[0] }, data: { status: "RETIRED" } });
    try {
      await play(started.attemptId, ids);
      await expect(completeAttempt(user.id, started.attemptId)).resolves.toMatchObject({ kind: "LEGENDARY" });
    } finally {
      await db.exercise.update({ where: { id: ids[0] }, data: { status: "APPROVED" } });
    }
  });

  it("turns the unit Legendary on the path", async () => {
    const unit = await finishUnit1(user.id);
    const stateOf = async () => (await getPathForUser(user.id))!.units.find((u) => u.id === unit.id)!.legendary;
    expect(await stateOf()).toBe("ready");
    const started = await startLegendary(user, unit.id);
    await play(
      started.attemptId,
      started.exercises.map((e) => e.id),
    );
    await completeAttempt(user.id, started.attemptId);
    expect(await stateOf()).toBe("legendary");
  });

  it("is locked on the path while lessons are left", async () => {
    const path = await getPathForUser(user.id);
    expect(path!.units[0].legendary).toBe("locked");
  });
});

describe("Explain", () => {
  it("is refused during the run and allowed once the run is over", async () => {
    const unit = await finishUnit1(user.id);
    const started = await startLegendary(user, unit.id);
    const id = started.exercises[0].id;
    const requestId = crypto.randomUUID();
    await submitAnswer(user.id, started.attemptId, id, wrongAnswer(await parsedOf(id)), new Date(), requestId);
    const ask = () =>
      explainAnswer(user.id, { attemptId: started.attemptId, exerciseId: id, requestId }, { writer: null });
    await expect(ask()).rejects.toMatchObject({ code: "not_found" });

    // Three more mistakes end the run; the answers it graded can now be explained.
    await play(
      started.attemptId,
      started.exercises.slice(1).map((e) => e.id),
      3,
    );
    expect(await db.lessonAttempt.findUniqueOrThrow({ where: { id: started.attemptId } })).toMatchObject({
      status: "FAILED",
    });
    await expect(ask()).resolves.toMatchObject({ verdict: "wrong" });
  });

  it("keeps an abandoned run's answers unexplained while a new run of the unit is live", async () => {
    const unit = await finishUnit1(user.id);
    const first = await startLegendary(user, unit.id);
    const id = first.exercises[0].id;
    const requestId = crypto.randomUUID();
    await submitAnswer(user.id, first.attemptId, id, wrongAnswer(await parsedOf(id)), new Date(), requestId);
    const ask = () =>
      explainAnswer(user.id, { attemptId: first.attemptId, exerciseId: id, requestId }, { writer: null });

    // Starting again abandons the first run, but the new draw can repeat the exercise: no explaining yet.
    const second = await startLegendary(user, unit.id);
    expect(await db.lessonAttempt.findUniqueOrThrow({ where: { id: first.attemptId } })).toMatchObject({
      status: "FAILED",
    });
    await expect(ask()).rejects.toMatchObject({ code: "not_found" });

    // Once the new run is over too, the old answer can be explained.
    await play(
      second.attemptId,
      second.exercises.map((e) => e.id),
    );
    await completeAttempt(user.id, second.attemptId);
    await expect(ask()).resolves.toMatchObject({ verdict: "wrong" });
  });
});
