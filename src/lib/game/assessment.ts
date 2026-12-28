/**
 * Placement, checkpoint and test-out rules. Pure; the server (`src/server/assessment.ts`) draws the
 * exercises, grades them and writes the results.
 *
 * Three tests share one player and one set of rules:
 *  - PLACEMENT: an adaptive staircase over the course's units. It starts in Unit 1, steps up a unit after enough
 *    correct answers and down after a wrong one, and ends after `PLACEMENT_LENGTH` questions. A unit counts
 *    correct answers and down after a wrong one, and ends after `PLACEMENT_LENGTH` questions. A unit counts
 *    as known when it has at least two right answers and more right than wrong, and the known units must be unbroken from
 *    Unit 1: one lucky guess in Unit 6 cannot skip Units 3 to 5.
 *  - TESTOUT: the same test over the unit before a locked unit. Passing unlocks everything before it.
 *
 * Tests have no hearts and reveal no answers. Speaking and match-pairs exercises are never drawn: the
 * first needs a microphone and the second can't be answered wrongly, so neither measures anything.
 */
import type { ExerciseType } from "@/lib/content/schema";

/**
 * Questions in a placement test. A perfect run needs `PLACEMENT_RIGHT_TO_KNOW` questions in each unit but the
 * last, so 23 covers all twelve units (2 × 11 = 22) with a slip to spare. Grow it when units are added; a unit
 * test checks it against course.yaml.
 */
export const PLACEMENT_LENGTH = 23;
/**
 * Right answers a unit needs to count as known. One is a coin flip on a four-option question; two
 * independent right answers are guessed about 6% of the time, and a wrong answer in between drops the
 * learner back, so skipping a unit by luck is rare while the test stays short.
 */
export const PLACEMENT_RIGHT_TO_KNOW = 2;
/** Questions in a checkpoint or test-out (fewer if the unit has fewer testable exercises). */
export const CHECKPOINT_LENGTH = 15;
/** Share of a checkpoint or test-out that must be right: 12 of 15, so at most 3 mistakes. */
export const PASS_FRACTION = 0.8;
/** A unit needs at least this many testable exercises to host a checkpoint or test-out. */
export const MIN_TEST_POOL = 8;

/** Exercise types a test never draws (see the header). */
export const UNTESTABLE_TYPES: readonly ExerciseType[] = ["speak", "match_pairs"];

/** One answered placement question: the unit it came from (0-based) and whether it was right. */
export type PlacementAnswer = { level: number; correct: boolean };

/** The unit (0-based) to ask about next, given the answers so far and how many units there are. */
export function nextLevel(history: readonly PlacementAnswer[], levels: number): number {
  const last = history.at(-1);
  if (!last) return 0;
  const top = Math.max(0, levels - 1);
  if (!last.correct) return Math.max(0, last.level - 1);
  // Stay in the unit until it has been answered right often enough to count, so one lucky guess never moves on.
  const right = history.filter((a) => a.level === last.level && a.correct).length;
  return right >= PLACEMENT_RIGHT_TO_KNOW ? Math.min(top, last.level + 1) : last.level;
}

/**
 * How many whole units the learner showed they know, counted from Unit 1 and capped at `levels - 1`: the
 * learner always starts in a unit, so even a perfect score places them into the last one. A unit counts
 * once it has `PLACEMENT_RIGHT_TO_KNOW` right answers and more right than wrong.
 */
export function placedUnits(history: readonly PlacementAnswer[], levels: number): number {
  let known = 0;
  while (known < levels - 1) {
    const here = history.filter((a) => a.level === known);
    const right = here.filter((a) => a.correct).length;
    if (right < PLACEMENT_RIGHT_TO_KNOW || right <= here.length - right) break;
    known++;
  }
  return known;
}

/** Did a checkpoint or test-out pass? Unanswered questions count as wrong. */
export function passedTest(correct: number, total: number): boolean {
  return total > 0 && correct / total >= PASS_FRACTION;
}

/** Questions to ask from a pool of `poolSize` testable exercises; 0 when the pool is too small. */
export function testSize(poolSize: number): number {
  return poolSize < MIN_TEST_POOL ? 0 : Math.min(CHECKPOINT_LENGTH, poolSize);
}

/** The lessons a placement or passed test-out unlocks: every lesson of the first `known` units. */
export function lessonsToUnlock(units: readonly { lessonIds: readonly string[] }[], known: number): string[] {
  return units.slice(0, Math.max(0, known)).flatMap((u) => u.lessonIds);
}

/**
 * Pick `size` items spread over their groups (skills): one from each group in turn, each group in the
 * order `random` shuffles it into, so no skill dominates a unit test.
 */
export function spreadPick<T extends { id: string; group: string }>(
  items: readonly T[],
  size: number,
  shuffle: (xs: readonly T[]) => T[],
): T[] {
  const groups = new Map<string, T[]>();
  for (const item of shuffle(items)) groups.set(item.group, [...(groups.get(item.group) ?? []), item]);
  const lists = [...groups.values()];
  const picked: T[] = [];
  for (let i = 0; picked.length < size && lists.some((l) => i < l.length); i++)
    for (const l of lists) if (l[i] && picked.length < size) picked.push(l[i]);
  return picked;
}
