/**
 * Legendary rules: replaying a finished unit as a harder challenge. Pure; the server
 * (`src/server/legendary.ts`, `src/server/lessons.ts`) draws the run, grades it and writes the result.
 *
 *  - Unlock: every lesson of the unit is complete (played or placed, as for the checkpoint) and the unit
 *    holds enough drawable exercises to fill a run (`legendaryUnlocked`).
 *  - The run: `LEGENDARY_LENGTH` exercises from the whole unit, about two thirds of them production
 *    (typed answers and word banks), the rest recognition (multiple choice), each kind spread over the
 *    unit's skills. It is played in the normal lesson player with no grammar cards or "?" help.
 *  - Mistakes: up to `LEGENDARY_MAX_MISTAKES`; the next one ends the run. No hearts are needed or lost.
 *  - Passing: every exercise answered right in the end, as in a lesson. The first pass of a unit pays
 *    `LEGENDARY_XP` and turns the unit gold on the path; a later pass pays nothing.
 */
import type { ExerciseType } from "@/lib/content/schema";
import { spreadPick, UNTESTABLE_TYPES } from "./assessment";
import type { XpAward } from "./xp";

/** Exercises in a run: about two lessons' worth. */
export const LEGENDARY_LENGTH = 18;
/** The smallest pool that can host a run; a run shrinks to the pool down to this. */
export const LEGENDARY_MIN_POOL = 15;
/** Mistakes a run survives. The next one ends it. */
export const LEGENDARY_MAX_MISTAKES = 3;
/**
 * XP for the first pass of a unit: two first-time lessons (2 × 20), because a run is about two lessons long
 * and is played without hints. Once per unit, so replays can't farm it.
 */
export const LEGENDARY_XP = 40;
/** Share of a run drawn from production exercises when the pool has enough of them. */
export const PRODUCTION_SHARE = 2 / 3;

/**
 * Types a run never draws, the same as the tests': speaking can be skipped without a microphone and
 * match pairs can't be answered wrongly, so neither could ever count against the mistake cap.
 */
export const LEGENDARY_TYPES_EXCLUDED: readonly ExerciseType[] = UNTESTABLE_TYPES;

/** Types where the learner produces the answer (types it or builds it from tiles) rather than picks it. */
const PRODUCTION_TYPES: ReadonlySet<ExerciseType> = new Set([
  "type_translation",
  "word_bank",
  "conjugate",
  "paradigm",
  "transform",
]);

/** Is this a production exercise? `find_root` is one only in its typed mode; its choice mode is multiple choice. */
export function isProduction(ex: { type: ExerciseType; mode?: string }): boolean {
  if (ex.type === "find_root") return ex.mode === "type";
  return PRODUCTION_TYPES.has(ex.type);
}

/** Can the learner play this unit at Legendary? `lessons` are the unit's lessons; `poolSize` its drawable exercises. */
export function legendaryUnlocked(
  lessons: readonly { playable: boolean; complete: boolean }[],
  poolSize: number,
): boolean {
  return lessons.length > 0 && lessons.every((l) => l.playable && l.complete) && legendarySize(poolSize) > 0;
}

/** Exercises in a run over a pool of `poolSize`; 0 when the pool is too small to host one. */
export function legendarySize(poolSize: number): number {
  return poolSize < LEGENDARY_MIN_POOL ? 0 : Math.min(LEGENDARY_LENGTH, poolSize);
}

/**
 * Draw a run of up to `size`: `PRODUCTION_SHARE` of it production, the rest recognition, topping up from the
 * other kind when one runs short. Each kind is spread over its groups (skills) by `spreadPick`, and the run is
 * shuffled at the end so the kinds are mixed.
 */
export function pickLegendary<T extends { id: string; group: string; production: boolean }>(
  items: readonly T[],
  size: number,
  shuffle: (xs: readonly T[]) => T[],
): T[] {
  const production = items.filter((i) => i.production);
  const recognition = items.filter((i) => !i.production);
  const p = spreadPick(production, production.length, shuffle);
  const r = spreadPick(recognition, recognition.length, shuffle);
  const wantRecognition = Math.min(r.length, size - Math.min(p.length, Math.round(size * PRODUCTION_SHARE)));
  const wantProduction = Math.min(p.length, size - wantRecognition);
  return shuffle([...p.slice(0, wantProduction), ...r.slice(0, wantRecognition)]);
}

/** Has a run with `mistakes` so far gone past the cap? */
export function legendaryRunOver(mistakes: number): boolean {
  return mistakes > LEGENDARY_MAX_MISTAKES;
}

/** Mistakes the run can still survive. */
export function legendaryMistakesLeft(mistakes: number): number {
  return Math.max(0, LEGENDARY_MAX_MISTAKES - mistakes);
}

/** XP for a passed run: `LEGENDARY_XP` the first time the unit is passed, nothing after. */
export function xpForLegendary(input: { firstPass: boolean }): XpAward {
  const breakdown: XpAward["breakdown"] = input.firstPass ? [{ label: "Legendary unit", amount: LEGENDARY_XP }] : [];
  return { total: breakdown.reduce((sum, b) => sum + b.amount, 0), breakdown };
}
