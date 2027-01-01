import { describe, expect, it } from "vitest";
import { EXERCISE_TYPES, type ExerciseType } from "@/lib/content/schema";
import { rng, shuffle } from "@/lib/random";
import {
  isProduction,
  LEGENDARY_LENGTH,
  LEGENDARY_MAX_MISTAKES,
  LEGENDARY_MIN_POOL,
  LEGENDARY_TYPES_EXCLUDED,
  LEGENDARY_XP,
  legendaryMistakesLeft,
  legendaryRunOver,
  legendarySize,
  legendaryUnlocked,
  pickLegendary,
  PRODUCTION_SHARE,
  xpForLegendary,
} from "./legendary";

describe("legendaryUnlocked", () => {
  const done = { playable: true, complete: true };
  it("opens once every lesson of the unit is complete and the pool can fill a run", () => {
    expect(legendaryUnlocked([done, done], LEGENDARY_MIN_POOL)).toBe(true);
  });
  it("stays shut while any lesson is left", () => {
    expect(legendaryUnlocked([done, { playable: true, complete: false }], 40)).toBe(false);
  });
  it("stays shut while a lesson has no approved content yet (the path shows it as coming soon)", () => {
    expect(legendaryUnlocked([done, { playable: false, complete: false }], 40)).toBe(false);
  });
  it("stays shut for a unit with no lessons or too few exercises", () => {
    expect(legendaryUnlocked([], 40)).toBe(false);
    expect(legendaryUnlocked([done], LEGENDARY_MIN_POOL - 1)).toBe(false);
  });
});

describe("legendarySize", () => {
  it("asks 15 to 20 questions", () => {
    expect(LEGENDARY_LENGTH).toBeGreaterThanOrEqual(15);
    expect(LEGENDARY_LENGTH).toBeLessThanOrEqual(20);
    expect(LEGENDARY_MIN_POOL).toBeGreaterThanOrEqual(15);
    expect(legendarySize(100)).toBe(LEGENDARY_LENGTH);
  });
  it("shrinks to a small pool but never below the minimum", () => {
    expect(legendarySize(LEGENDARY_MIN_POOL)).toBe(LEGENDARY_MIN_POOL);
    expect(legendarySize(LEGENDARY_MIN_POOL - 1)).toBe(0);
  });
});

describe("isProduction", () => {
  it("counts typed answers and word banks as production", () => {
    for (const type of ["type_translation", "word_bank", "conjugate", "paradigm", "transform"] as const)
      expect(isProduction({ type })).toBe(true);
    expect(isProduction({ type: "find_root", mode: "type" })).toBe(true);
  });
  it("counts multiple choice as recognition", () => {
    for (const type of ["select_translation", "fill_blank", "listen_select", "dialogue"] as const)
      expect(isProduction({ type })).toBe(false);
    expect(isProduction({ type: "find_root", mode: "choice" })).toBe(false);
  });
  it("never draws a type whose mistakes can't count", () => {
    // Speaking can be skipped without a microphone and match pairs can't be answered wrongly.
    expect([...LEGENDARY_TYPES_EXCLUDED].sort()).toEqual(["match_pairs", "speak"]);
    const drawable = EXERCISE_TYPES.filter((t: ExerciseType) => !LEGENDARY_TYPES_EXCLUDED.includes(t));
    expect(drawable).toHaveLength(EXERCISE_TYPES.length - 2);
  });
});

describe("pickLegendary", () => {
  type Item = { id: string; group: string; production: boolean };
  /** `n` items of one kind spread over skills a and b. */
  const make = (prefix: string, n: number, production: boolean): Item[] =>
    Array.from({ length: n }, (_, i) => ({ id: `${prefix}${i}`, group: i % 2 ? "a" : "b", production }));
  const mix = (seed: number) => (xs: readonly Item[]) => shuffle(xs, rng(seed));

  it("leans towards production: two thirds of the run when the pool has them", () => {
    const pool = [...make("p", 16, true), ...make("r", 24, false)];
    for (const seed of [1, 2, 3, 4, 5]) {
      const run = pickLegendary(pool, LEGENDARY_LENGTH, mix(seed));
      expect(run).toHaveLength(LEGENDARY_LENGTH);
      expect(run.filter((i) => i.production)).toHaveLength(Math.round(LEGENDARY_LENGTH * PRODUCTION_SHARE));
    }
  });

  it("is far more production-heavy than the pool it draws from", () => {
    const pool = [...make("p", 16, true), ...make("r", 24, false)];
    const run = pickLegendary(pool, LEGENDARY_LENGTH, mix(9));
    const share = run.filter((i) => i.production).length / run.length;
    expect(share).toBeGreaterThan(16 / 40);
  });

  it("tops up from the other kind when one runs short", () => {
    const fewProduction = pickLegendary([...make("p", 3, true), ...make("r", 30, false)], 18, mix(1));
    expect(fewProduction).toHaveLength(18);
    expect(fewProduction.filter((i) => i.production)).toHaveLength(3);
    const fewRecognition = pickLegendary([...make("p", 30, true), ...make("r", 2, false)], 18, mix(1));
    expect(fewRecognition).toHaveLength(18);
    expect(fewRecognition.filter((i) => !i.production)).toHaveLength(2);
  });

  it("never repeats an exercise or exceeds the pool", () => {
    const pool = [...make("p", 5, true), ...make("r", 5, false)];
    const run = pickLegendary(pool, 18, mix(3));
    expect(run).toHaveLength(10);
    expect(new Set(run.map((i) => i.id)).size).toBe(10);
  });

  it("spreads each kind over the unit's skills", () => {
    const pool = [...make("p", 16, true), ...make("r", 24, false)];
    const run = pickLegendary(pool, LEGENDARY_LENGTH, mix(4));
    const skills = (production: boolean) => new Set(run.filter((i) => i.production === production).map((i) => i.group));
    expect(skills(true)).toEqual(new Set(["a", "b"]));
    expect(skills(false)).toEqual(new Set(["a", "b"]));
  });

  it("mixes the kinds rather than serving all production first", () => {
    const pool = [...make("p", 16, true), ...make("r", 24, false)];
    const run = pickLegendary(pool, LEGENDARY_LENGTH, mix(5));
    const firstSix = run.slice(0, 6).map((i) => i.production);
    const lastSix = run.slice(-6).map((i) => i.production);
    expect(firstSix.includes(false) || lastSix.includes(true)).toBe(true);
  });
});

describe("the mistake cap", () => {
  it("allows three mistakes and ends the run on the fourth", () => {
    expect(LEGENDARY_MAX_MISTAKES).toBe(3);
    expect(legendaryRunOver(0)).toBe(false);
    expect(legendaryRunOver(3)).toBe(false);
    expect(legendaryRunOver(4)).toBe(true);
  });
  it("counts down the mistakes left, never below zero", () => {
    expect(legendaryMistakesLeft(0)).toBe(3);
    expect(legendaryMistakesLeft(3)).toBe(0);
    expect(legendaryMistakesLeft(4)).toBe(0);
  });
});

describe("xpForLegendary", () => {
  it("pays the Legendary bonus on the first pass of a unit", () => {
    expect(xpForLegendary({ firstPass: true })).toEqual({
      total: LEGENDARY_XP,
      breakdown: [{ label: "Legendary unit", amount: LEGENDARY_XP }],
    });
  });
  it("pays nothing for passing the same unit again", () => {
    expect(xpForLegendary({ firstPass: false })).toEqual({ total: 0, breakdown: [] });
  });
  it("is worth about two first-time lessons, since a run is about two lessons long and has no hints", () => {
    expect(LEGENDARY_XP).toBe(40);
  });
});
