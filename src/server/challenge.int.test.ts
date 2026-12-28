/**
 * Integration tests for the speed round: starting needs learned words, and a finish is judged against
 * the server's recorded start (too early, too late, capped score), pays once per round, stops paying
 * XP after the daily limit, doubles under a boost and records the personal best and Speedster.
 * Words come from the shipped pagbati skill (lesson 1 teaches exactly five words).
 */
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import type { User } from "@/generated/prisma/client";
import { CHALLENGE } from "@/lib/game/challenge";
import { unlockAllAchievementsSilently } from "@/test/achievements";
import { ChallengeError, finishRound, getChallengeCard, startRound } from "./challenge";

const NOW = new Date("2026-12-09T12:00:00Z"); // timezone UTC
const SEC = 1000;
let user: User;
let n = 0;

beforeEach(async () => {
  user = await db.user.create({
    data: { email: `challenge${Date.now()}-${n++}@test.local`, name: "Racer", passwordHash: "x", timezone: "UTC" },
  });
  await unlockAllAchievementsSilently(user.id);
});

afterAll(async () => {
  await db.$disconnect();
});

/** Finish pagbati's lessons so their words count as learned (lesson 1 alone teaches five). */
async function learn(lessons: number[]) {
  for (const order of lessons) {
    const lesson = await db.lesson.findFirstOrThrow({ where: { order, skill: { slug: "pagbati" } } });
    await db.lessonProgress.create({ data: { userId: user.id, lessonId: lesson.id, firstCompletedAt: NOW } });
  }
}

const after = (ms: number) => new Date(NOW.getTime() + ms);
async function code(promise: Promise<unknown>): Promise<string> {
  const error = await promise.then(
    () => null,
    (e: unknown) => e,
  );
  expect(error).toBeInstanceOf(ChallengeError);
  return (error as ChallengeError).code;
}
/** Start a round at NOW and finish it at the end of its window. */
async function play(claimed: number, startedAt = NOW) {
  const round = await startRound(user.id, startedAt);
  return {
    round,
    result: await finishRound(user.id, round.roundId, claimed, new Date(startedAt.getTime() + round.durationMs)),
  };
}

describe("startRound", () => {
  it("needs enough learned words", async () => {
    expect(await code(startRound(user.id, NOW))).toBe("not_enough_words");
    expect(await getChallengeCard(user.id)).toMatchObject({ best: 0, canPlay: false });
  });

  it("serves the learned words only, with unique texts, and records the start", async () => {
    await learn([1]);
    const round = await startRound(user.id, NOW);
    expect(round.durationMs).toBe(60_000);
    expect(round.words).toHaveLength(5);
    expect(new Set(round.words.map((w) => w.tagalog.toLowerCase())).size).toBe(5);
    expect(round.words.map((w) => w.tagalog).sort()).toEqual(["hindi", "kumusta", "mabuti", "oo", "salamat"]);
    const row = await db.challengeRound.findUniqueOrThrow({ where: { id: round.roundId } });
    expect(row).toMatchObject({ userId: user.id, startedAt: NOW, durationMs: 60_000, finishedAt: null });
    expect((await getChallengeCard(user.id)).canPlay).toBe(true);
  });
});

describe("finishRound", () => {
  beforeEach(() => learn([1, 2]));

  it("pays 1 XP per 2 pairs, stores the score and counts the XP everywhere", async () => {
    const { round, result } = await play(13);
    expect(result).toMatchObject({ score: 13, capped: false, xp: 6, boostBonus: 0, newBest: true, previousBest: 0 });
    const row = await db.challengeRound.findUniqueOrThrow({ where: { id: round.roundId } });
    expect(row).toMatchObject({ score: 13, xpAwarded: 6, xpBonus: 0 });
    expect(await db.xpEvent.findMany({ where: { userId: user.id }, select: { reason: true, amount: true } })).toEqual([
      { reason: "challenge", amount: 6 },
    ]);
    expect((await db.user.findUniqueOrThrow({ where: { id: user.id } })).totalXp).toBe(6);
    expect((await db.dailyActivity.findFirstOrThrow({ where: { userId: user.id } })).xp).toBe(6);
  });

  it("rejects a finish before the window could have ended, and a later honest finish still works", async () => {
    const round = await startRound(user.id, NOW);
    expect(await code(finishRound(user.id, round.roundId, 30, after(20 * SEC)))).toBe("too_early");
    expect(await db.xpEvent.count({ where: { userId: user.id } })).toBe(0);
    expect((await finishRound(user.id, round.roundId, 4, after(60 * SEC))).score).toBe(4);
  });

  it("rejects a finish long after the window, without paying", async () => {
    const round = await startRound(user.id, NOW);
    expect(await code(finishRound(user.id, round.roundId, 10, after(60 * SEC + CHALLENGE.graceMs + 1)))).toBe(
      "too_late",
    );
    expect(await db.xpEvent.count({ where: { userId: user.id } })).toBe(0);
    expect((await db.challengeRound.findUniqueOrThrow({ where: { id: round.roundId } })).finishedAt).toBeNull();
  });

  it("caps an impossible score at what 400 ms a pair allows", async () => {
    const { result } = await play(5000);
    expect(result).toMatchObject({ score: 150, capped: true, xp: CHALLENGE.maxXp });
  });

  it("rejects a malformed score", async () => {
    const round = await startRound(user.id, NOW);
    expect(await code(finishRound(user.id, round.roundId, -3, after(60 * SEC)))).toBe("invalid");
    expect(await code(finishRound(user.id, round.roundId, 2.5, after(60 * SEC)))).toBe("invalid");
  });

  it("refuses another learner's round and an unknown id", async () => {
    const round = await startRound(user.id, NOW);
    const other = await db.user.create({
      data: { email: `other${Date.now()}@test.local`, name: "O", passwordHash: "x" },
    });
    expect(await code(finishRound(other.id, round.roundId, 5, after(60 * SEC)))).toBe("not_found");
    expect(await code(finishRound(user.id, "nope", 5, after(60 * SEC)))).toBe("not_found");
  });

  it("pays once: a replay returns the stored result and changes nothing", async () => {
    const { round, result } = await play(20);
    const replay = await finishRound(user.id, round.roundId, 150, after(61 * SEC));
    expect(replay).toMatchObject({ alreadyDone: true, score: 20, xp: result.xp, newBest: false });
    expect(await db.xpEvent.count({ where: { userId: user.id } })).toBe(1);
    expect((await db.user.findUniqueOrThrow({ where: { id: user.id } })).totalXp).toBe(result.xp);
  });

  it("pays once when two finishes race", async () => {
    const round = await startRound(user.id, NOW);
    const at = after(60 * SEC);
    const results = await Promise.all([
      finishRound(user.id, round.roundId, 20, at),
      finishRound(user.id, round.roundId, 20, at),
    ]);
    expect(results.filter((r) => !r.alreadyDone)).toHaveLength(1);
    expect(await db.xpEvent.count({ where: { userId: user.id } })).toBe(1);
  });

  it("doubles the XP under a boost as a separate boost event", async () => {
    await db.user.update({ where: { id: user.id }, data: { xpBoostUntil: after(61 * SEC + 60_000) } });
    const { result } = await play(20);
    expect(result).toMatchObject({ xp: 10, boostBonus: 10, todayXp: 20 });
    const events = await db.xpEvent.findMany({ where: { userId: user.id }, orderBy: { reason: "asc" } });
    expect(events.map((e) => [e.reason, e.amount])).toEqual([
      ["boost", 10],
      ["challenge", 10],
    ]);
    expect((await db.user.findUniqueOrThrow({ where: { id: user.id } })).totalXp).toBe(20);
  });

  it("stops paying XP after the day's paid rounds, but still records scores", async () => {
    for (let i = 0; i < CHALLENGE.xpRoundsPerDay; i++) {
      expect((await play(10, after(i * 100 * SEC))).result.xp).toBe(5);
    }
    const { result } = await play(10, after(10_000 * SEC));
    expect(result).toMatchObject({ xp: 0, xpLimitReached: true, score: 10 });
    expect((await db.user.findUniqueOrThrow({ where: { id: user.id } })).totalXp).toBe(5 * CHALLENGE.xpRoundsPerDay);
  });

  it("flags a new best only when the score beats every earlier round", async () => {
    expect((await play(12)).result).toMatchObject({ newBest: true, previousBest: 0 });
    expect((await play(8, after(100 * SEC))).result).toMatchObject({ newBest: false, previousBest: 12 });
    expect((await play(12, after(200 * SEC))).result).toMatchObject({ newBest: false, previousBest: 12 });
    expect((await play(15, after(300 * SEC))).result).toMatchObject({ newBest: true, previousBest: 12 });
    expect(await getChallengeCard(user.id)).toMatchObject({ best: 15 });
  });

  it("a zero-pair round is never a new best and pays nothing", async () => {
    expect((await play(0)).result).toMatchObject({ score: 0, xp: 0, newBest: false });
  });

  it("unlocks Speedster's first tier at 10 pairs, paying its gems once", async () => {
    await db.achievementUnlock.deleteMany({ where: { userId: user.id, achievementKey: "speedster" } });
    const { result } = await play(10);
    expect(result.achievements.map((a) => [a.key, a.tier])).toEqual([["speedster", 1]]);
    expect((await db.user.findUniqueOrThrow({ where: { id: user.id } })).gems).toBe(10);
    expect((await play(10, after(100 * SEC))).result.achievements).toEqual([]);
  });
});
