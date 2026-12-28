import { describe, expect, it } from "vitest";
import { loadCourseFile } from "@/lib/content/course";
import { COURSE_FILE } from "@/lib/content/paths";
import { rng, shuffle } from "@/lib/random";
import {
  CHECKPOINT_LENGTH,
  lessonsToUnlock,
  MIN_TEST_POOL,
  nextLevel,
  passedTest,
  PLACEMENT_LENGTH,
  PLACEMENT_RIGHT_TO_KNOW,
  placedUnits,
  spreadPick,
  testSize,
  type PlacementAnswer,
} from "./assessment";

/** Play a staircase where the learner answers right exactly at levels below `knows` (0-based). */
function simulate(knows: number, levels: number, length = PLACEMENT_LENGTH): PlacementAnswer[] {
  const history: PlacementAnswer[] = [];
  for (let i = 0; i < length; i++) {
    const level = nextLevel(history, levels);
    history.push({ level, correct: level < knows });
  }
  return history;
}

const at = (level: number, ...results: boolean[]): PlacementAnswer[] => results.map((correct) => ({ level, correct }));

describe("nextLevel", () => {
  it("starts in the first unit", () => expect(nextLevel([], 8)).toBe(0));
  it("asks again in the same unit until it has enough right answers, then steps up", () => {
    expect(nextLevel(at(0, true), 8)).toBe(0);
    expect(nextLevel(at(0, true, true), 8)).toBe(1);
  });
  it("steps down after a wrong answer", () => {
    expect(nextLevel(at(2, false), 8)).toBe(1);
  });
  it("stays inside the course", () => {
    expect(nextLevel(at(7, true, true), 8)).toBe(7);
    expect(nextLevel(at(0, false), 8)).toBe(0);
  });
  it("copes with a one-unit course", () => expect(nextLevel(at(0, true, true), 1)).toBe(0));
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
  it("fits a perfect run over every unit of the shipped course in the test length, with a slip to spare", () => {
    const units = loadCourseFile(COURSE_FILE).units.length;
    // Every unit but the last needs PLACEMENT_RIGHT_TO_KNOW right answers before the run can move on.
    expect(PLACEMENT_LENGTH).toBeGreaterThanOrEqual(PLACEMENT_RIGHT_TO_KNOW * (units - 1) + 1);
    const perfect = simulate(units, units);
    expect(Math.max(...perfect.map((a) => a.level))).toBe(units - 1);
  });
  it("does not count a unit from one right answer", () => {
    expect(placedUnits(at(0, true), 8)).toBe(0);
    expect(placedUnits([...at(0, true), ...at(1, true)], 8)).toBe(0);
  });
  it("does not count a unit with as many wrong answers as right", () => {
    expect(placedUnits(at(0, true, true, false, false), 8)).toBe(0);
    expect(placedUnits(at(0, true, true, false), 8)).toBe(1);
  });
  it("does not let a lucky guess skip units that were never shown", () => {
    expect(placedUnits([...at(0, false, false), ...at(5, true, true)], 8)).toBe(0);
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
