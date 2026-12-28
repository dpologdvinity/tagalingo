import { describe, expect, it } from "vitest";
import { rng, shuffle } from "@/lib/random";
import {
  CHECKPOINT_LENGTH,
  lessonsToUnlock,
  MIN_TEST_POOL,
  nextLevel,
  passedTest,
  placedUnits,
  spreadPick,
  testSize,
  type PlacementAnswer,
} from "./assessment";

/** Play a staircase where the learner answers right exactly at levels below `knows` (0-based). */
function simulate(knows: number, levels: number, length = 12): PlacementAnswer[] {
  const history: PlacementAnswer[] = [];
  for (let i = 0; i < length; i++) {
    const level = nextLevel(history, levels);
    history.push({ level, correct: level < knows });
  }
  return history;
}

describe("nextLevel", () => {
  it("starts in the first unit", () => expect(nextLevel([], 8)).toBe(0));
  it("steps up after a right answer and down after a wrong one", () => {
    expect(nextLevel([{ level: 2, correct: true }], 8)).toBe(3);
    expect(nextLevel([{ level: 2, correct: false }], 8)).toBe(1);
  });
  it("stays inside the course", () => {
    expect(nextLevel([{ level: 7, correct: true }], 8)).toBe(7);
    expect(nextLevel([{ level: 0, correct: false }], 8)).toBe(0);
  });
  it("copes with a one-unit course", () => expect(nextLevel([{ level: 0, correct: true }], 1)).toBe(0));
});

describe("placedUnits", () => {
  it("places a learner who knows nothing in the first unit", () => {
    expect(placedUnits(simulate(0, 8), 8)).toBe(0);
  });
  it("finds how far a learner knows", () => {
    for (const knows of [1, 2, 3, 5]) expect(placedUnits(simulate(knows, 8), 8)).toBe(knows);
  });
  it("never places past the last unit, even after a perfect run", () => {
    expect(placedUnits(simulate(8, 8), 8)).toBe(7);
  });
  it("needs more right than wrong in a unit", () => {
    const history: PlacementAnswer[] = [
      { level: 0, correct: true },
      { level: 1, correct: true },
      { level: 2, correct: true },
      { level: 3, correct: false },
      { level: 2, correct: false },
      { level: 1, correct: false },
    ];
    // Unit 1: 1 right. Unit 2: 1 right, 1 wrong (not enough). So only Unit 1 is known.
    expect(placedUnits(history, 8)).toBe(1);
  });
  it("does not let a lucky guess skip units that were never shown", () => {
    const history: PlacementAnswer[] = [
      { level: 0, correct: false },
      { level: 0, correct: false },
      { level: 5, correct: true },
    ];
    expect(placedUnits(history, 8)).toBe(0);
  });
  it("counts a unit nobody asked about as unknown", () => {
    expect(placedUnits([], 8)).toBe(0);
  });
});

describe("passedTest and testSize", () => {
  it("passes at 80 percent", () => {
    expect(passedTest(12, 15)).toBe(true);
    expect(passedTest(11, 15)).toBe(false);
    expect(passedTest(0, 0)).toBe(false);
  });
  it("sizes a test from the pool", () => {
    expect(testSize(MIN_TEST_POOL - 1)).toBe(0);
    expect(testSize(MIN_TEST_POOL)).toBe(MIN_TEST_POOL);
    expect(testSize(500)).toBe(CHECKPOINT_LENGTH);
  });
});

describe("lessonsToUnlock", () => {
  const units = [{ lessonIds: ["a", "b"] }, { lessonIds: ["c"] }, { lessonIds: ["d"] }];
  it("unlocks every lesson of the known units, in course order", () => {
    expect(lessonsToUnlock(units, 0)).toEqual([]);
    expect(lessonsToUnlock(units, 2)).toEqual(["a", "b", "c"]);
    expect(lessonsToUnlock(units, 99)).toEqual(["a", "b", "c", "d"]);
  });
});

describe("spreadPick", () => {
  const items = ["x1", "x2", "x3", "x4", "y1", "y2", "z1"].map((id) => ({ id, group: id[0] }));
  const mix = (xs: readonly (typeof items)[number][]) => shuffle(xs, rng(7));
  it("takes one from each group in turn", () => {
    const groups = spreadPick(items, 6, mix).map((i) => i.group);
    expect(groups.slice(0, 3).sort()).toEqual(["x", "y", "z"]);
    expect(groups.slice(3, 5).sort()).toEqual(["x", "y"]);
  });
  it("has no repeats and never exceeds what exists", () => {
    const all = spreadPick(items, 50, mix);
    expect(all).toHaveLength(items.length);
    expect(new Set(all.map((i) => i.id)).size).toBe(items.length);
  });
});
