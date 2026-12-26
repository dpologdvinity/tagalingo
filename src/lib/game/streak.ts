/**
 * Streaks are counted in calendar days of the learner's own timezone. Days are represented as
 * "YYYY-MM-DD" strings so they compare and store trivially and never drift with DST.
 *
 * `lastStreakDay` is the last day the streak covers: a lesson day or a frozen day. A frozen day keeps
 * the streak alive without adding to `currentStreak`. Freezes are settled lazily by `settleStreak`.
 */

export type StreakState = { currentStreak: number; longestStreak: number; lastStreakDay: string | null };

/** Calendar day of `instant` in `timeZone` (falls back to UTC for unknown zones). */
export function dayKey(instant: Date, timeZone: string): string {
  let fmt: Intl.DateTimeFormat;
  try {
    fmt = new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" });
  } catch {
    fmt = new Intl.DateTimeFormat("en-CA", { timeZone: "UTC", year: "numeric", month: "2-digit", day: "2-digit" });
  }
  // en-CA formats as YYYY-MM-DD.
  return fmt.format(instant);
}

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;

/** Shift a YYYY-MM-DD day by `n` days. */
export function addDays(day: string, n: number): string {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/** Calendar days from `from` to `to` (negative when `to` is earlier), computed on UTC dates like `addDays`. */
export function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY_MS);
}

/**
 * Calendar day `daysAgo` days before today's, in `timeZone`. Steps back by calendar days rather than
 * by 24-hour spans, which land on the same (or a skipped) local date around a DST change.
 */
export function dayKeyDaysAgo(now: Date, daysAgo: number, timeZone: string): string {
  return addDays(dayKey(now, timeZone), -daysAgo);
}

/**
 * An instant on the calendar day `daysAgo` days before today's in `timeZone`, preferably
 * `minutesEarlier` before the same time of day (for seed data that wants a spread of times). Going
 * back whole 24-hour spans can miss the day: a DST change shifts the clock by an hour, and a large
 * `minutesEarlier` crosses midnight. So it tries that instant and an hour either side, then one minute
 * before the same time of day (and an hour either side) so the instant is always on the intended day
 * for the seed's activity rows. Never later than `now`.
 */
export function instantOnDayAgo(now: Date, daysAgo: number, timeZone: string, minutesEarlier = 1): Date {
  const day = dayKeyDaysAgo(now, daysAgo, timeZone);
  const at = (minutes: number) => now.getTime() - daysAgo * DAY_MS - minutes * 60_000;
  const wanted = new Date(at(minutesEarlier));
  const candidates = [at(minutesEarlier), at(1)].flatMap((t) => [t, t + HOUR_MS, t - HOUR_MS]).map((t) => new Date(t));
  return candidates.find((c) => c <= now && dayKey(c, timeZone) === day) ?? wanted;
}

/** New streak state after completing a lesson on `today`. */
export function applyLessonToStreak(state: StreakState, today: string): StreakState & { extended: boolean } {
  if (state.lastStreakDay !== null && today <= state.lastStreakDay) return { ...state, extended: false };
  const continues = state.lastStreakDay === addDays(today, -1);
  const currentStreak = continues ? state.currentStreak + 1 : 1;
  return {
    currentStreak,
    longestStreak: Math.max(state.longestStreak, currentStreak),
    lastStreakDay: today,
    extended: true,
  };
}

/** A streak plus the freeze bookkeeping `settleStreak` needs. */
export type FreezeState = StreakState & { streakFreezes: number; streakBrokenOn: string | null };

/** What settling a day changed: nothing, freezes bridged missed days, or the streak ended. */
export type StreakSettlement =
  | { kind: "none" }
  | { kind: "bridged"; frozenDays: string[]; state: FreezeState }
  | { kind: "broken"; missedDays: number; state: FreezeState };

/**
 * Settle the days missed between `lastStreakDay` and `today`. If every missed day can be covered by a
 * held freeze, consume one freeze per day and move `lastStreakDay` to yesterday (the streak itself is
 * unchanged). Otherwise the streak is judged ended: nothing is consumed (a partial bridge would burn
 * freezes and still leave a gap) and `streakBrokenOn` records the judgement so a freeze bought later
 * cannot bridge the same gap. Idempotent: a settled state returns `none` for the same day.
 */
export function settleStreak(state: FreezeState, today: string): StreakSettlement {
  const { lastStreakDay } = state;
  if (state.currentStreak === 0 || lastStreakDay === null) return { kind: "none" };
  if (state.streakBrokenOn !== null && state.streakBrokenOn > lastStreakDay) return { kind: "none" };
  // Nothing missed yet; also covers today < lastStreakDay after a timezone change westwards.
  if (today <= addDays(lastStreakDay, 1)) return { kind: "none" };

  const missed = daysBetween(lastStreakDay, today) - 1;
  if (missed <= state.streakFreezes) {
    const frozenDays = Array.from({ length: missed }, (_, i) => addDays(lastStreakDay, i + 1));
    return {
      kind: "bridged",
      frozenDays,
      state: { ...state, lastStreakDay: addDays(today, -1), streakFreezes: state.streakFreezes - missed },
    };
  }
  return { kind: "broken", missedDays: missed, state: { ...state, streakBrokenOn: today } };
}

/** Length of the run of consecutive frozen days ending at `yesterday`. */
export function trailingFrozenDays(frozen: readonly string[], yesterday: string): number {
  const days = new Set(frozen);
  let run = 0;
  while (days.has(addDays(yesterday, -run))) run++;
  return run;
}

/** Streak to display: a streak survives until the end of the day after the last lesson. */
export function visibleStreak(state: Pick<StreakState, "currentStreak" | "lastStreakDay">, today: string): number {
  if (!state.lastStreakDay) return 0;
  return state.lastStreakDay === today || state.lastStreakDay === addDays(today, -1) ? state.currentStreak : 0;
}

/** The first instant of the local calendar day containing `now` in `timeZone` (found by bisection, so DST-safe). */
export function startOfLocalDay(now: Date, timeZone: string): Date {
  const today = dayKey(now, timeZone);
  let lo = now.getTime() - 25 * HOUR_MS; // always on an earlier day
  let hi = now.getTime(); // always on today
  while (hi - lo > 1) {
    const mid = lo + Math.floor((hi - lo) / 2);
    if (dayKey(new Date(mid), timeZone) === today) hi = mid;
    else lo = mid;
  }
  return new Date(hi);
}

/**
 * An instant `offsetMs` before `now` that never leaves today's local day, for seed data that wants
 * today's rows spread over a few minutes. Just after local midnight there isn't room, so offsets are
 * scaled down together (keeping their order) to fit in the time since midnight; with room to spare
 * the result is exactly `now - offsetMs`. `maxOffsetMs` is the largest offset the caller will use.
 */
export function withinToday(now: Date, timeZone: string, offsetMs: number, maxOffsetMs: number): Date {
  const room = now.getTime() - startOfLocalDay(now, timeZone).getTime();
  const scale = Math.min(1, Math.max(0, room - 1000) / maxOffsetMs);
  return new Date(now.getTime() - Math.round(offsetMs * scale));
}
