/**
 * Placement, checkpoint and test-out rules. Pure; the server (`src/server/assessment.ts`) draws the
 * exercises, grades them and writes the results.
 *
 * Three tests share one player and one set of rules:
 *  - PLACEMENT: an adaptive staircase over the course's units. It starts in Unit 1, steps up a unit after enough
 *    correct answers and down after a wrong one. It ends when the learner reaches the last unit, when they
 *    fail the first unit they don't know yet (`placementFinished`), or after `placementLength` questions. A unit counts
 *    as known when it has at least two right answers and more right than wrong, and the known units must be unbroken from
 *    Unit 1: one lucky guess in Unit 6 cannot skip Units 3 to 5.
 *  - TESTOUT: the same test over the unit before a locked unit. Passing unlocks everything before it.
 *
 * Tests have no hearts and reveal no answers. Speaking and match-pairs exercises are never drawn: the
 * first needs a microphone and the second can't be answered wrongly, so neither measures anything.
 */
import type { ExerciseType } from "@/lib/content/schema";

/**
 * Right answers a unit needs to count as known. One is a coin flip on a four-option question; two
 * independent right answers are guessed about 6% of the time, and a wrong answer in between drops the
 * learner back, so skipping a unit by luck is rare while the test stays short.
 */
export const PLACEMENT_RIGHT_TO_KNOW = 2;
/**
 * Questions a placement may ask beyond the minimum perfect run, room for three slips. A slip above Unit 1 costs
 * two questions (the wrong answer, then one right answer back in the unit below) and one in Unit 1; three slips
 * at two questions each is `3 * PLACEMENT_RIGHT_TO_KNOW`.
 */
export const PLACEMENT_SLACK = 3 * PLACEMENT_RIGHT_TO_KNOW;
/** Hard ceiling on a placement's length however large the course grows. */
export const PLACEMENT_MAX_LENGTH = 60;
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

/**
 * The most questions a placement over `levels` testable units asks. A perfect run needs
 * `PLACEMENT_RIGHT_TO_KNOW` right answers in each unit but the last, plus `PLACEMENT_SLACK` for three slips, capped at
 * `PLACEMENT_MAX_LENGTH`. It follows the course, so adding units needs no edit here. Most learners stop sooner.
 */
export function placementLength(levels: number): number {
  return Math.min(PLACEMENT_MAX_LENGTH, PLACEMENT_RIGHT_TO_KNOW * Math.max(0, levels - 1) + PLACEMENT_SLACK);
}

/**
 * Is the placement over? Yes once the learner has shown they know every unit but the last (a perfect run), once
 * they've failed the first unit they don't know yet, or once `placementLength` questions are used.
 * Failing a unit means two or more wrong answers in it with no more right than wrong: the unit can't be passed
 * without a run of luck the test won't wait for, and every unit above it would only be harder.
 */
export function placementFinished(history: readonly PlacementAnswer[], levels: number): boolean {
  if (history.length >= placementLength(levels)) return true;
  const known = placedUnits(history, levels);
  if (known >= levels - 1) return true;
  const here = history.filter((a) => a.level === known);
  const right = here.filter((a) => a.correct).length;
  const wrong = here.length - right;
  return wrong >= 2 && right <= wrong;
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
