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
  PLACEMENT_MAX_LENGTH,
  PLACEMENT_SLACK,
  placementFinished,
  placementLength,
  PLACEMENT_RIGHT_TO_KNOW,
  placedUnits,
  spreadPick,
  testSize,
  type PlacementAnswer,
} from "./assessment";

/** Play a staircase, as the server does, where the learner answers right exactly at levels below `knows` (0-based). */
function simulate(knows: number, levels: number): PlacementAnswer[] {
  const history: PlacementAnswer[] = [];
  while (!placementFinished(history, levels)) {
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
  it("fits a perfect run over every unit of the shipped course in the test length", () => {
    const units = loadCourseFile(COURSE_FILE).units.length;
    const perfect = simulate(units, units);
    expect(placedUnits(perfect, units)).toBe(units - 1);
    expect(perfect.length).toBe(PLACEMENT_RIGHT_TO_KNOW * (units - 1));
    expect(perfect.length).toBeLessThanOrEqual(placementLength(units));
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

describe("placementLength", () => {
  it("scales with the number of units: two right answers each but the last, plus slack", () => {
    expect(placementLength(2)).toBe(PLACEMENT_RIGHT_TO_KNOW + PLACEMENT_SLACK);
    expect(placementLength(12) - placementLength(11)).toBe(PLACEMENT_RIGHT_TO_KNOW);
    expect(placementLength(16)).toBeGreaterThan(placementLength(12));
  });
  it("is capped however large the course grows", () => {
    expect(placementLength(500)).toBe(PLACEMENT_MAX_LENGTH);
  });
});

describe("placementFinished", () => {
  it("is not finished before anything is asked", () => expect(placementFinished([], 8)).toBe(false));
  it("ends a learner who fails Unit 1 after two wrong answers", () => {
    expect(placementFinished(at(0, false), 8)).toBe(false);
    expect(placementFinished(at(0, false, false), 8)).toBe(true);
    expect(simulate(0, 8)).toHaveLength(2);
  });
  it("ends after wrong, right, wrong and right, wrong, wrong, but not on a pass despite a slip", () => {
    expect(placementFinished(at(0, false, true, false), 8)).toBe(true);
    expect(placementFinished(at(0, true, false, false), 8)).toBe(true);
    expect(placementFinished(at(0, false, true, true), 8)).toBe(false);
  });
  it("judges the first unit the learner doesn't know, not an earlier one they passed", () => {
    // Unit 1 known; a slip in it later (after stepping down) isn't a failure of the frontier unit.
    const history = [...at(0, true, true), ...at(1, false), ...at(0, false)];
    expect(placementFinished(history, 8)).toBe(false);
  });
  it("ends a learner who knows some units at the first one they fail", () => {
    for (const knows of [1, 3, 5]) {
      const history = simulate(knows, 8);
      expect(placedUnits(history, 8)).toBe(knows);
      expect(history.length).toBeLessThanOrEqual(PLACEMENT_RIGHT_TO_KNOW * knows + PLACEMENT_SLACK);
      expect(history.length).toBeLessThan(placementLength(8));
    }
  });
  it("ends a perfect run at the last unit, still within the length", () => {
    const history = simulate(8, 8);
    expect(placedUnits(history, 8)).toBe(7);
    expect(history).toHaveLength(PLACEMENT_RIGHT_TO_KNOW * 7);
  });
  it("ends a run with a slip on the way up that still reaches the last unit", () => {
    const history: PlacementAnswer[] = [];
    while (!placementFinished(history, 6)) {
      const level = nextLevel(history, 6);
      history.push({ level, correct: history.length !== 4 });
    }
    expect(placedUnits(history, 6)).toBe(5);
    expect(history.length).toBeLessThanOrEqual(placementLength(6));
  });
  it("still reaches the last unit after any two slips, over every unit of the shipped course", () => {
    const units = loadCourseFile(COURSE_FILE).units.length;
    // A slip is a wrong answer where the learner would have been right. Try every pair of question positions.
    const run = (slips: ReadonlySet<number>): PlacementAnswer[] => {
      const history: PlacementAnswer[] = [];
      while (!placementFinished(history, units)) {
        history.push({ level: nextLevel(history, units), correct: !slips.has(history.length) });
      }
      return history;
    };
    for (let a = 0; a < placementLength(units); a++)
      for (let b = a + 1; b < placementLength(units); b++) {
        const history = run(new Set([a, b]));
        // Only slips in different units count: two wrong answers in one unit fail it, by design. A slip position
        // beyond the end of the run never happens.
        if (history.length > b && history[a].level !== history[b].level)
          expect(placedUnits(history, units), `slips at ${a} and ${b}`).toBe(units - 1);
      }
  });
  it("ends at the length cap", () => {
    const stuck = Array.from({ length: placementLength(8) }, () => ({ level: 7, correct: true }));
    expect(placementFinished(stuck, 8)).toBe(true);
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
