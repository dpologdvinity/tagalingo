/**
 * Double XP boost: the window arithmetic. Pure; the server (`src/server/boost.ts`) stores the window as
 * `User.xpBoostUntil` and writes the bonus XP.
 *
 * Rules (decisions recorded here, as the brief left them open):
 *   - While the window is open, XP earned from lessons, practice and speed rounds is doubled. The
 *     window is judged at the instant the XP is awarded (the completion time), not when the session began.
 *   - The doubled part is its own `XpEvent` (reason "boost"), so the ledger shows base and bonus
 *     separately. The bonus counts everywhere XP counts: `User.totalXp`, the daily goal, the weekly
 *     league and the XP quests (as Duolingo's does).
 *   - A purchase while a boost runs is refused ("Your boost is already running"); there is no stacking
 *     for gems. A free grant (all three daily quests claimed) extends a running window instead of being lost.
 */

/** Tunable numbers. Pinned by a test so a change is deliberate. */
export const BOOST = { price: 100, minutes: 15, questMinutes: 15, multiplier: 2 } as const;

/** Idempotency key for the free boost earned by claiming all of local `day`'s quests. */
export const questBoostKey = (day: string): string => `quests:${day}`;

/** Whether a boost ending at `until` is running at `now`. */
export function boostActive(until: Date | null, now: Date): until is Date {
  return until !== null && until.getTime() > now.getTime();
}

/** Milliseconds left in the window, 0 when none is running. */
export function boostRemainingMs(until: Date | null, now: Date): number {
  return boostActive(until, now) ? until.getTime() - now.getTime() : 0;
}

/** Extra XP a boost adds to `xp` earned at `now`: the base again (x2 total), or 0 outside the window. */
export function boostBonus(xp: number, until: Date | null, now: Date): number {
  return boostActive(until, now) ? xp * (BOOST.multiplier - 1) : 0;
}

/** The new window end after granting `minutes`: from now when idle, appended to a running window. */
export function extendBoost(until: Date | null, now: Date, minutes: number): Date {
  const from = boostActive(until, now) ? until : now;
  return new Date(from.getTime() + minutes * 60_000);
}
