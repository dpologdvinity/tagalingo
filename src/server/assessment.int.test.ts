/**
 * Integration tests for placement, checkpoints and test-outs against a real Postgres: what each test
 * writes, what it must never write (XP, gems for playing, learning stats), the one-time bonus under
 * concurrency, the test-out rate limit, and that answers never leave the server early.
 */
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import { parseExercise, type ExerciseType } from "@/lib/content/schema";
import type { ClientExercise } from "@/lib/content/client-view";
import {
  CHECKPOINT_LENGTH,
  nextLevel,
  PLACEMENT_RIGHT_TO_KNOW,
  placementLength,
  type PlacementAnswer,
} from "@/lib/game/assessment";
import { CHECKPOINT_GEMS } from "@/lib/game/gems";
import { correctAnswer, wrongAnswer } from "@/test/answers";
import { expectLedgerConsistent } from "@/test/ledger";
import type { User } from "@/generated/prisma/client";
import { answerTest, finishTest, startTest, type TestSpec } from "./assessment";
import { getPathForUser } from "./course";
import { learnedWordRows } from "./learned-words";
import { getDayActivity } from "./quests";
import { getDueReviewIds } from "./review";
import { resetTestPools } from "./test-pools";
import { wordStates } from "./words";
import { completeAttempt, startAttempt, submitAnswer } from "./lessons";

let user: User;
let n = 0;

beforeEach(async () => {
  user = await db.user.create({
    data: { email: `assess${Date.now()}-${n++}@test.local`, name: "Test Learner", passwordHash: "x", timezone: "UTC" },
  });
});

afterAll(async () => {
  await db.$disconnect();
});

async function parsedOf(id: string) {
  const row = await db.exercise.findUniqueOrThrow({ where: { id } });
  return parseExercise(row.type as ExerciseType, row.payload);
}

/** Answer every question of a started test; `right(i)` says whether question i (0-based) is answered correctly. */
async function playTest(
  u: User,
  spec: TestSpec,
  right: (i: number, ex: ClientExercise) => boolean = () => true,
  now = new Date(),
) {
  const started = await startTest(u, spec, now);
  let current: ClientExercise | null = started.exercise;
  for (let i = 0; current; i++) {
    const parsed = await parsedOf(current.id);
    const progress = await answerTest(
      u.id,
      started.attemptId,
      current.id,
      right(i, current) ? correctAnswer(parsed) : wrongAnswer(parsed),
      now,
    );
    current = progress.next;
  }
  return { started, finish: () => finishTest(u.id, started.attemptId, now) };
}

/** Units that have approved exercises, in order: the course's other units are still "coming soon". */
async function units() {
  const all = await db.unit.findMany({
    orderBy: { order: "asc" },
    // Course order matters: lessonIdsOf(unit)[0] must be the unit's first, unlocked lesson.
    include: {
      skills: {
        orderBy: { order: "asc" },
        include: { lessons: { orderBy: { order: "asc" }, select: { id: true } } },
      },
    },
  });
  const counts = await Promise.all(
    all.map((u) => db.exercise.count({ where: { status: "APPROVED", lesson: { skill: { unitId: u.id } } } })),
  );
  return all.filter((_, i) => counts[i] > 0);
}

const lessonIdsOf = (unit: Awaited<ReturnType<typeof units>>[number]) =>
  unit.skills.flatMap((s) => s.lessons.map((l) => l.id));

async function completeUnit(userId: string, unitIndex: number) {
  const unit = (await units())[unitIndex];
  await db.lessonProgress.createMany({ data: lessonIdsOf(unit).map((lessonId) => ({ userId, lessonId })) });
  return unit;
}

describe("placement", () => {
  it("places a learner who answers everything right into the last unit, and pays nothing", async () => {
    const all = await units();
    expect(all.length).toBeGreaterThanOrEqual(3); // the shipped course has content for at least three units
    const { started, finish } = await playTest(user, { kind: "PLACEMENT" });
    expect(started.total).toBe(placementLength(all.length));
    const result = await finish();

    // A perfect run asks two questions in every unit but the last, then stops: it never needs the full length.
    const asked = PLACEMENT_RIGHT_TO_KNOW * (all.length - 1);
    expect(result).toMatchObject({ kind: "PLACEMENT", passed: true, correct: asked, total: asked });
    expect(result.unit?.order).toBe(all.at(-1)!.order);
    const unlocked = all.slice(0, -1).flatMap(lessonIdsOf);
    const rows = await db.lessonProgress.findMany({ where: { userId: user.id } });
    expect(rows.map((r) => r.lessonId).sort()).toEqual([...unlocked].sort());
    expect(new Set(rows.map((r) => r.source))).toEqual(new Set(["PLACEMENT"]));
    expect(result.unlockedLessons).toBe(unlocked.length);

    // Not learning activity: no XP, gems, streak or activity rows, and no words learned.
    const after = await db.user.findUniqueOrThrow({ where: { id: user.id } });
    expect(after).toMatchObject({ totalXp: 0, gems: 0, currentStreak: 0, hearts: 5 });
    expect(await db.xpEvent.count({ where: { userId: user.id } })).toBe(0);
    expect(await db.dailyActivity.count({ where: { userId: user.id } })).toBe(0);
    expect(await db.gemTransaction.count({ where: { userId: user.id } })).toBe(0);
    expect(await db.patternProgress.count({ where: { userId: user.id } })).toBe(0);
    expect((await learnedWordRows(db, user.id)).words).toEqual([]);

    // The path opens at the placed unit.
    const path = await getPathForUser(user.id);
    expect(path!.units.slice(0, all.length - 1).every((u) => u.skills.every((s) => s.state === "complete"))).toBe(true);
    expect(path!.units[all.length - 1].skills[0].state).toBe("active");
  });

  it("places a learner who answers everything wrong into Unit 1 after two questions and unlocks nothing", async () => {
    const { finish } = await playTest(user, { kind: "PLACEMENT" }, () => false);
    const result = await finish();
    expect(result).toMatchObject({ passed: true, correct: 0, total: 2, unlockedLessons: 0 });
    expect(result.unit?.order).toBe(1);
    expect(await db.lessonProgress.count({ where: { userId: user.id } })).toBe(0);
  });

  it("steps up after right answers and down after wrong ones", async () => {
    const all = await units();
    const levelOf = new Map(all.flatMap((u, i) => lessonIdsOf(u).map((id) => [id, i] as const)));
    const levels: number[] = [];
    const { started } = await playTest(user, { kind: "PLACEMENT" }, (i) => i < 3 || i % 2 === 0);
    const attempt = await db.lessonAttempt.findUniqueOrThrow({ where: { id: started.attemptId } });
    const rows = await db.exercise.findMany({ where: { id: { in: attempt.exerciseIds } } });
    for (const id of attempt.exerciseIds) levels.push(levelOf.get(rows.find((r) => r.id === id)!.lessonId)!);
    // Replay the staircase over the answers given: right answers climb once a unit has enough, wrong ones drop.
    const expected: number[] = [];
    const history: PlacementAnswer[] = [];
    for (let i = 0; i < levels.length; i++) {
      expected.push(nextLevel(history, all.length));
      history.push({ level: expected[i], correct: i < 3 || i % 2 === 0 });
    }
    expect(levels).toEqual(expected);
    expect(new Set(levels).size).toBeGreaterThan(1);
    expect(new Set(attempt.exerciseIds).size).toBe(attempt.exerciseIds.length);
  });

  it("stops at the first unit the learner fails and places them at the last unit they passed", async () => {
    const all = await units();
    // Right, right (Unit 1 known), wrong in Unit 2, right back in Unit 1, then wrong in Unit 2 again: failed.
    const { started, finish } = await playTest(user, { kind: "PLACEMENT" }, (i) => i < 2 || i === 3);
    const result = await finish();
    expect(result.unit?.order).toBe(all[1].order);
    expect(result.total).toBe(5);
    expect(result.total).toBeLessThan(started.total);
    expect(result.unlockedLessons).toBe(lessonIdsOf(all[0]).length);
  });

  it("serves one question at a time and never sends an answer or a verdict", async () => {
    const started = await startTest(user, { kind: "PLACEMENT" });
    const parsed = await parsedOf(started.exercise.id);
    const progress = await answerTest(user.id, started.attemptId, started.exercise.id, correctAnswer(parsed));
    const wire = JSON.stringify({ started, progress });
    expect(wire).not.toMatch(/answerIndex|"answers"|"correct|"explanation"/);
    expect(Object.keys(progress).sort()).toEqual(["answered", "next"]);
  });

  it("refuses a second answer to a question, a finish before the end, and a second finish", async () => {
    const started = await startTest(user, { kind: "PLACEMENT" });
    const parsed = await parsedOf(started.exercise.id);
    await answerTest(user.id, started.attemptId, started.exercise.id, correctAnswer(parsed));
    await expect(
      answerTest(user.id, started.attemptId, started.exercise.id, correctAnswer(parsed)),
    ).rejects.toMatchObject({ code: "invalid" });
    await expect(finishTest(user.id, started.attemptId)).rejects.toMatchObject({ code: "incomplete" });
    // Nothing the failed finish tried to serve was kept.
    expect((await db.lessonAttempt.findUniqueOrThrow({ where: { id: started.attemptId } })).exerciseIds).toHaveLength(
      2,
    );

    const { finish } = await playTest(user, { kind: "PLACEMENT" });
    await finish();
    await expect(finish()).rejects.toMatchObject({ code: "not_in_progress" });
  });

  it("cannot be completed as a lesson", async () => {
    const started = await startTest(user, { kind: "PLACEMENT" });
    await expect(completeAttempt(user.id, started.attemptId)).rejects.toMatchObject({ code: "invalid" });
  });

  it("leaves a played lesson alone and lets a placed lesson be played for first-time XP", async () => {
    const all = await units();
    const played = lessonIdsOf(all[0])[0];
    await db.lessonProgress.create({ data: { userId: user.id, lessonId: played, timesCompleted: 2 } });
    await (await playTest(user, { kind: "PLACEMENT" })).finish();
    expect(
      await db.lessonProgress.findUniqueOrThrow({ where: { userId_lessonId: { userId: user.id, lessonId: played } } }),
    ).toMatchObject({
      source: "PLAYED",
      timesCompleted: 2,
    });

    const placed = lessonIdsOf(all[0])[1];
    const attempt = await startAttempt(user, placed);
    for (const id of attempt.exercises.map((e) => e.id))
      await submitAnswer(user.id, attempt.attemptId, id, correctAnswer(await parsedOf(id)));
    const result = await completeAttempt(user.id, attempt.attemptId);
    // First-completion XP (10 + 5 perfect + ...) is paid because the lesson was only unlocked, never played.
    expect(result.xp.total).toBeGreaterThan(0);
    expect(result.xp.breakdown.map((l) => l.label)).toContain("First time");
    expect(
      await db.lessonProgress.findUniqueOrThrow({ where: { userId_lessonId: { userId: user.id, lessonId: placed } } }),
    ).toMatchObject({
      source: "PLAYED",
      timesCompleted: 1,
    });
  });
});

describe("checkpoint", () => {
  it("opens only when every lesson of the unit is finished", async () => {
    const [unit1] = await units();
    await expect(startTest(user, { kind: "CHECKPOINT", unitId: unit1.id })).rejects.toMatchObject({ code: "locked" });
    await completeUnit(user.id, 0);
    const started = await startTest(user, { kind: "CHECKPOINT", unitId: unit1.id });
    expect(started.total).toBe(CHECKPOINT_LENGTH);
  });

  it("crowns the unit, pays the bonus and the first Unit Champion tier once", async () => {
    const unit = await completeUnit(user.id, 0);
    const result = await (await playTest(user, { kind: "CHECKPOINT", unitId: unit.id })).finish();
    expect(result).toMatchObject({ passed: true, crowned: true, correct: CHECKPOINT_LENGTH, total: CHECKPOINT_LENGTH });
    // Finishing the unit's lessons also earned Wordsmith, which this first sync back-fills.
    const unlocked = result.achievements.map((a) => `${a.key}:${a.tier}`);
    expect(unlocked).toContain("unit_champion:1");
    expect(result.gems.total).toBe(CHECKPOINT_GEMS + result.achievements.reduce((sum, a) => sum + a.gems, 0));
    expect(result.gems.balance).toBe(result.gems.total);
    expect(await db.unitCrown.count({ where: { userId: user.id, unitId: unit.id } })).toBe(1);
    const after = await db.user.findUniqueOrThrow({ where: { id: user.id } });
    expect(after).toMatchObject({ totalXp: 0, hearts: 5 });
    await expectLedgerConsistent(user.id);

    // A second pass is a pass, but pays and crowns nothing.
    const again = await (await playTest(user, { kind: "CHECKPOINT", unitId: unit.id })).finish();
    expect(again).toMatchObject({ passed: true, crowned: false, gems: { total: 0 } });
    expect(await db.gemTransaction.count({ where: { userId: user.id, reason: "CHECKPOINT" } })).toBe(1);
  });

  it("fails below 80 percent: no crown, no gems", async () => {
    const unit = await completeUnit(user.id, 0);
    const wrong = 4; // 11 of 15 is under 80 percent
    const result = await (await playTest(user, { kind: "CHECKPOINT", unitId: unit.id }, (i) => i >= wrong)).finish();
    expect(result).toMatchObject({ passed: false, crowned: false, correct: CHECKPOINT_LENGTH - wrong });
    expect(await db.unitCrown.count({ where: { userId: user.id } })).toBe(0);
    expect(await db.gemTransaction.count({ where: { userId: user.id } })).toBe(0);
  });

  it("passes with three mistakes", async () => {
    const unit = await completeUnit(user.id, 0);
    const result = await (await playTest(user, { kind: "CHECKPOINT", unitId: unit.id }, (i) => i >= 3)).finish();
    expect(result).toMatchObject({ passed: true, correct: CHECKPOINT_LENGTH - 3 });
  });

  it("pays once even if two finishes of the same attempt race", async () => {
    const unit = await completeUnit(user.id, 0);
    const { finish } = await playTest(user, { kind: "CHECKPOINT", unitId: unit.id });
    const settled = await Promise.allSettled([finish(), finish(), finish()]);
    expect(settled.filter((s) => s.status === "fulfilled")).toHaveLength(1);
    expect(await db.gemTransaction.count({ where: { userId: user.id, reason: "CHECKPOINT" } })).toBe(1);
    await expectLedgerConsistent(user.id);
  });

  it("does not send answers early", async () => {
    const unit = await completeUnit(user.id, 0);
    const started = await startTest(user, { kind: "CHECKPOINT", unitId: unit.id });
    expect(JSON.stringify(started)).not.toMatch(/answerIndex|"answers"/);
  });
});

describe("test-out", () => {
  it("unlocks every lesson before the unit on a pass, without crowning or paying", async () => {
    const all = await units();
    const result = await (await playTest(user, { kind: "TESTOUT", unitId: all[2].id })).finish();
    expect(result).toMatchObject({ passed: true, crowned: false, gems: { total: 0 } });
    const unlocked = [...lessonIdsOf(all[0]), ...lessonIdsOf(all[1])];
    expect(result.unlockedLessons).toBe(unlocked.length);
    const rows = await db.lessonProgress.findMany({ where: { userId: user.id } });
    expect(rows.map((r) => r.lessonId).sort()).toEqual([...unlocked].sort());
    expect(new Set(rows.map((r) => r.source))).toEqual(new Set(["PLACEMENT"]));
    expect(await db.unitCrown.count({ where: { userId: user.id } })).toBe(0);
    expect((await getPathForUser(user.id))!.units[2].skills[0].state).toBe("active");
  });

  it("tests the unit before the target", async () => {
    const all = await units();
    const started = await startTest(user, { kind: "TESTOUT", unitId: all[2].id });
    const attempt = await db.lessonAttempt.findUniqueOrThrow({ where: { id: started.attemptId } });
    const rows = await db.exercise.findMany({
      where: { id: { in: attempt.exerciseIds } },
      select: { lessonId: true },
    });
    const previous = new Set(lessonIdsOf(all[1]));
    expect(rows.every((r) => previous.has(r.lessonId))).toBe(true);
  });

  it("unlocks nothing on a fail", async () => {
    const all = await units();
    const result = await (await playTest(user, { kind: "TESTOUT", unitId: all[1].id }, () => false)).finish();
    expect(result).toMatchObject({ passed: false, unlockedLessons: 0 });
    expect(await db.lessonProgress.count({ where: { userId: user.id } })).toBe(0);
  });

  it("allows one try per unit per hour, and other units are unaffected", async () => {
    const all = await units();
    const t0 = new Date("2027-01-01T10:00:00Z");
    await startTest(user, { kind: "TESTOUT", unitId: all[2].id }, t0);
    await expect(
      startTest(user, { kind: "TESTOUT", unitId: all[2].id }, new Date(t0.getTime() + 30 * 60_000)),
    ).rejects.toMatchObject({ code: "rate_limited" });
    await expect(startTest(user, { kind: "TESTOUT", unitId: all[1].id }, t0)).resolves.toBeTruthy();
    await expect(
      startTest(user, { kind: "TESTOUT", unitId: all[2].id }, new Date(t0.getTime() + 61 * 60_000)),
    ).resolves.toBeTruthy();
  });

  it("is refused for the first unit and for a unit that is already open", async () => {
    const all = await units();
    await expect(startTest(user, { kind: "TESTOUT", unitId: all[0].id })).rejects.toMatchObject({ code: "invalid" });
    await completeUnit(user.id, 0);
    await expect(startTest(user, { kind: "TESTOUT", unitId: all[1].id })).rejects.toMatchObject({ code: "invalid" });
  });

  it("keeps a learner's tests out of other learners' hands", async () => {
    const started = await startTest(user, { kind: "PLACEMENT" });
    const other = await db.user.create({
      data: { email: `other${Date.now()}@test.local`, name: "O", passwordHash: "x" },
    });
    const parsed = await parsedOf(started.exercise.id);
    await expect(
      answerTest(other.id, started.attemptId, started.exercise.id, correctAnswer(parsed)),
    ).rejects.toMatchObject({ code: "not_in_progress" });
    await expect(finishTest(other.id, started.attemptId)).rejects.toMatchObject({ code: "not_in_progress" });
  });
});

describe("tests are not learning activity", () => {
  it("leave quests, spaced review and the Words page untouched", async () => {
    const unit = await completeUnit(user.id, 0);
    await (await playTest(user, { kind: "CHECKPOINT", unitId: unit.id })).finish();
    await (await playTest(user, { kind: "PLACEMENT" })).finish();
    const later = new Date(Date.now() + 30 * 86_400_000);

    expect(await getDueReviewIds(user.id, later)).toEqual([]);
    // The unit's lessons are "played" here, but no word has any answer evidence from tests.
    const evidence = (await wordStates(user.id, later)).filter((w) => w.word.attempts > 0);
    expect(evidence).toEqual([]);
    const today = await getDayActivity(db, user, new Date());
    expect(today).toMatchObject({ sessions: 0, lessons: 0, listeningCorrect: 0, grammarCorrect: 0, xp: 0 });
  });
});

describe("the path", () => {
  it("shows checkpoint states and where Jump here? is offered", async () => {
    const all = await units();
    const states = async () => (await getPathForUser(user.id))!.units.map((u) => [u.checkpoint, u.jump]);

    // A fresh learner: Unit 1 is open (checkpoint locked, no jump), later units with content offer a jump.
    expect((await states()).slice(0, all.length)).toEqual([
      ["locked", false],
      ["locked", true],
      ...all.slice(2).map(() => ["locked", true]),
    ]);

    const unit = await completeUnit(user.id, 0);
    expect((await states())[0]).toEqual(["ready", false]);
    // Unit 2 is open now, so it offers no jump; Unit 3 still does.
    expect((await states())[1]).toEqual(["locked", false]);
    expect((await states())[2][1]).toBe(true);

    await (await playTest(user, { kind: "CHECKPOINT", unitId: unit.id })).finish();
    expect((await states())[0]).toEqual(["crowned", false]);
  });
});

describe("scoping: lesson and test paths refuse each other's attempts", () => {
  it("submitAnswer (the lesson path) refuses a test attempt and records nothing", async () => {
    const started = await startTest(user, { kind: "PLACEMENT" });
    const parsed = await parsedOf(started.exercise.id);
    await expect(
      submitAnswer(user.id, started.attemptId, started.exercise.id, correctAnswer(parsed)),
    ).rejects.toMatchObject({ code: "not_in_progress" });
    expect(await db.attemptAnswer.count({ where: { attemptId: started.attemptId } })).toBe(0);
  });

  it("answerTest (the test path) refuses a lesson attempt and records nothing", async () => {
    const lesson = lessonIdsOf((await units())[0])[0];
    const attempt = await startAttempt(user, lesson);
    const id = attempt.exercises[0].id;
    await expect(answerTest(user.id, attempt.attemptId, id, correctAnswer(await parsedOf(id)))).rejects.toMatchObject({
      code: "not_in_progress",
    });
    expect(await db.attemptAnswer.count({ where: { attemptId: attempt.attemptId } })).toBe(0);
  });

  it("accepts only the question that was served, and the test can still be finished afterwards", async () => {
    const unit = await completeUnit(user.id, 0);
    const started = await startTest(user, { kind: "CHECKPOINT", unitId: unit.id });
    const attempt = await db.lessonAttempt.findUniqueOrThrow({ where: { id: started.attemptId } });
    const later = attempt.exerciseIds[3];
    await expect(
      answerTest(user.id, started.attemptId, later, correctAnswer(await parsedOf(later))),
    ).rejects.toMatchObject({ code: "invalid" });
    expect(await db.attemptAnswer.count({ where: { attemptId: started.attemptId } })).toBe(0);

    let current: ClientExercise | null = started.exercise;
    while (current) {
      current = (await answerTest(user.id, started.attemptId, current.id, correctAnswer(await parsedOf(current.id))))
        .next;
    }
    await expect(finishTest(user.id, started.attemptId)).resolves.toMatchObject({ passed: true });
  });
});

describe("placement limits", () => {
  it("is free before anything is played, but a second placement waits an hour", async () => {
    const t0 = new Date("2027-02-01T10:00:00Z");
    await (await playTest(user, { kind: "PLACEMENT" }, () => true, t0)).finish();
    // The first retake spends the hourly try; a second inside the hour is refused.
    await startTest(user, { kind: "PLACEMENT" }, new Date(t0.getTime() + 5 * 60_000));
    await expect(startTest(user, { kind: "PLACEMENT" }, new Date(t0.getTime() + 30 * 60_000))).rejects.toMatchObject({
      code: "rate_limited",
    });
    await expect(startTest(user, { kind: "PLACEMENT" }, new Date(t0.getTime() + 70 * 60_000))).resolves.toBeTruthy();
  });

  it("is limited from the first try once a lesson has been played", async () => {
    await completeUnit(user.id, 0);
    const t0 = new Date("2027-03-01T10:00:00Z");
    await startTest(user, { kind: "PLACEMENT" }, t0);
    await expect(startTest(user, { kind: "PLACEMENT" }, new Date(t0.getTime() + 60_000))).rejects.toMatchObject({
      code: "rate_limited",
    });
  });

  it("lets a learner who has not placed yet restart an unfinished first placement", async () => {
    await startTest(user, { kind: "PLACEMENT" });
    await expect(startTest(user, { kind: "PLACEMENT" })).resolves.toBeTruthy();
  });
});

describe("units and lessons without approved content", () => {
  /** Run `fn` with the given exercises demoted to DRAFT, then put them back (and the pool cache with them). */
  async function withoutApproved(where: object, fn: () => Promise<void>) {
    const ids = (await db.exercise.findMany({ where: { status: "APPROVED", ...where }, select: { id: true } })).map(
      (e) => e.id,
    );
    await db.exercise.updateMany({ where: { id: { in: ids } }, data: { status: "DRAFT" } });
    resetTestPools();
    try {
      await fn();
    } finally {
      await db.exercise.updateMany({ where: { id: { in: ids } }, data: { status: "APPROVED" } });
      resetTestPools();
    }
  }

  it("placement skips an empty middle unit: it is never marked known, and the units after it still open", async () => {
    const all = await units();
    expect(all.length).toBeGreaterThanOrEqual(4);
    const empty = all[1];
    await withoutApproved({ lesson: { skill: { unitId: empty.id } } }, async () => {
      const { started, finish } = await playTest(user, { kind: "PLACEMENT" });
      expect(started.total).toBe(placementLength(all.length - 1));
      const result = await finish();
      expect(result.unit?.order).toBe(all.at(-1)!.order);
      const rows = await db.lessonProgress.findMany({ where: { userId: user.id } });
      const expected = all
        .slice(0, -1)
        .filter((u) => u.id !== empty.id)
        .flatMap(lessonIdsOf);
      expect(rows.map((r) => r.lessonId).sort()).toEqual([...expected].sort());
    });
    // Once the unit has content, its lessons are still to be played.
    const path = await getPathForUser(user.id);
    expect(path!.units[all.indexOf(empty)].skills.some((s) => s.state === "active")).toBe(true);
  });

  it("placement does not mark a lesson without approved exercises done inside a tested unit", async () => {
    const all = await units();
    const lessonId = lessonIdsOf(all[1])[0];
    await withoutApproved({ lessonId }, async () => {
      await (await playTest(user, { kind: "PLACEMENT" })).finish();
      const done = new Set((await db.lessonProgress.findMany({ where: { userId: user.id } })).map((r) => r.lessonId));
      expect(done.has(lessonId)).toBe(false);
      expect(done.has(lessonIdsOf(all[1])[1])).toBe(true);
    });
  });

  it("a test-out across an empty unit unlocks only lessons that have content", async () => {
    const all = await units();
    const empty = all[1];
    await withoutApproved({ lesson: { skill: { unitId: empty.id } } }, async () => {
      const result = await (await playTest(user, { kind: "TESTOUT", unitId: all[3].id })).finish();
      expect(result.passed).toBe(true);
      const rows = await db.lessonProgress.findMany({ where: { userId: user.id } });
      expect(rows.map((r) => r.lessonId).sort()).toEqual([...lessonIdsOf(all[0]), ...lessonIdsOf(all[2])].sort());
    });
  });

  it("counts a unit that only has speaking exercises as content to unlock", async () => {
    const all = await units();
    const speakOnly = all[1];
    await withoutApproved(
      { lesson: { skill: { unitId: speakOnly.id } }, type: { notIn: ["speak", "match_pairs"] } },
      async () => {
        // Keep one approved speak exercise so the unit is playable on the path but has nothing testable.
        const result = await (await playTest(user, { kind: "PLACEMENT" })).finish();
        const done = new Set((await db.lessonProgress.findMany({ where: { userId: user.id } })).map((r) => r.lessonId));
        const withContent = (
          await db.lesson.findMany({
            where: { skill: { unitId: speakOnly.id }, exercises: { some: { status: "APPROVED" } } },
            select: { id: true },
          })
        ).map((l) => l.id);
        expect(result.unit?.order).toBe(all.at(-1)!.order);
        for (const id of withContent) expect(done.has(id)).toBe(true);
      },
    );
  });
});
