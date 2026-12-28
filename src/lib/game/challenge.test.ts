import { describe, expect, it } from "vitest";
import { CHALLENGE, challengeXp, dedupeWords, validateFinish } from "./challenge";

const startedAt = new Date("2026-12-29T10:00:00Z");
const finish = (afterMs: number, claimed: number, durationMs = 60_000) =>
  validateFinish({ startedAt, finishedAt: new Date(startedAt.getTime() + afterMs), durationMs, claimed });

describe("CHALLENGE constants", () => {
  it("pins the tunable numbers so a change is deliberate", () => {
    expect(CHALLENGE).toEqual({
      defaultSeconds: 60,
      minSeconds: 10,
      minMsPerPair: 400,
      earlyToleranceMs: 1500,
      graceMs: 15_000,
      pairsPerXp: 2,
      maxXp: 10,
      xpRoundsPerDay: 5,
      boardSize: 5,
      minWords: 8,
      poolSize: 80,
    });
  });
});

describe("validateFinish", () => {
  it("accepts a finish at the end of the window and keeps a plausible score", () => {
    expect(finish(60_100, 18)).toEqual({ ok: true, score: 18, capped: false });
  });

  it("caps a score above what 400 ms a pair allows (60 s -> 150 pairs)", () => {
    expect(finish(60_000, 400)).toEqual({ ok: true, score: 150, capped: true });
    expect(finish(60_000, 150)).toEqual({ ok: true, score: 150, capped: false });
  });

  it("measures the cap against the window, not the (late) arrival time", () => {
    expect(finish(70_000, 400)).toMatchObject({ ok: true, score: 150 });
  });

  it("rejects a finish before the window could have ended", () => {
    expect(finish(20_000, 5)).toEqual({ ok: false, code: "too_early" });
    expect(finish(58_499, 5)).toEqual({ ok: false, code: "too_early" });
    expect(finish(58_500, 5)).toMatchObject({ ok: true });
  });

  it("rejects a finish after the window plus the grace", () => {
    expect(finish(75_000, 5)).toMatchObject({ ok: true });
    expect(finish(75_001, 5)).toEqual({ ok: false, code: "too_late" });
  });

  it("rejects scores that are not whole non-negative numbers", () => {
    for (const bad of [-1, 1.5, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(finish(60_000, bad)).toEqual({ ok: false, code: "invalid" });
    }
  });

  it("judges against the duration stored with the round", () => {
    expect(finish(10_000, 5, 10_000)).toMatchObject({ ok: true, score: 5 });
    expect(finish(60_000, 5, 10_000)).toEqual({ ok: false, code: "too_late" });
  });
});

describe("challengeXp", () => {
  it("pays 1 XP per 2 pairs, rounded down, capped per round", () => {
    expect(challengeXp(0, 0)).toBe(0);
    expect(challengeXp(1, 0)).toBe(0);
    expect(challengeXp(7, 0)).toBe(3);
    expect(challengeXp(20, 0)).toBe(10);
    expect(challengeXp(150, 0)).toBe(10);
  });

  it("pays nothing once the day's paid rounds are used up", () => {
    expect(challengeXp(20, 4)).toBe(10);
    expect(challengeXp(20, 5)).toBe(0);
  });
});

describe("dedupeWords", () => {
  it("drops words that would make a match ambiguous (same Tagalog or same English, case-insensitive)", () => {
    const words = [
      { id: "1", tagalog: "bahay", english: "house" },
      { id: "2", tagalog: "Bahay", english: "home" },
      { id: "3", tagalog: "tahanan", english: "House" },
      { id: "4", tagalog: "aso", english: "dog" },
    ];
    expect(dedupeWords(words).map((w) => w.id)).toEqual(["1", "4"]);
  });
});
