/**
 * Monthly challenges: one challenge per calendar month, rotating through a small set, with progress
 * derived from rows the app already writes. Pure; the server (`src/server/monthly.ts`) loads the rows,
 * and pays a completed challenge once through the gem ledger with a permanent badge.
 *
 * Months are the learner's own: a month is the "YYYY-MM" prefix of the local day (`dayKey`), so the
 * boundaries are timezone-correct and DST never needs a special case (there is no midnight arithmetic).
 * Each metric is a sum over the month's local days:
 *   - xp         DailyActivity.xp
 *   - sessions   DailyActivity.lessons (lessons and practice sessions, as the row counts them)
 *   - goalDays   DailyActivity rows with goalMet (the daily goal reached that day, stamped when it happened)
 *   - quests     GemTransaction rows with reason QUEST (one per claim), by their local `day`
 *
 * Targets are set for a normal month, which the tests encode: practising on 20 days of February (the
 * shortest month) at the default "Regular" goal of 20 XP, with two sessions of 10-20 XP and two daily quests
 * claimed on each of those days. So 500 XP is 25 XP on 20 days; 30 sessions is one and a half a day; 20 goal
 * days is two days in three of a 30-day month; and 30 quests is one of the three offered each day, or all
 * three on 10 days. A learner who joins late in the month may not make it; the next month starts fresh.
 */
import { dayKey } from "./streak";

/** Gems for completing the month's challenge, paid once per month. About a 30-day streak milestone's worth. */
export const MONTHLY_GEMS = 100;

/** What a monthly challenge measures. */
export type MonthlyMetric = "xp" | "sessions" | "goalDays" | "quests";

/** A challenge definition; `title` is learner-facing copy for one month ("YYYY-MM"). */
export type MonthlyChallengeDef = {
  key: string;
  metric: MonthlyMetric;
  target: number;
  title: (month: string) => string;
};

/** The rotation, in order; a month draws `MONTHLY_CHALLENGES[monthIndex % length]`. */
export const MONTHLY_CHALLENGES = [
  { key: "monthly_xp", metric: "xp", target: 500, title: (m: string) => `Earn 500 XP in ${monthName(m)}` },
  {
    key: "monthly_sessions",
    metric: "sessions",
    target: 30,
    title: (m: string) => `Finish 30 lessons or practice sessions in ${monthName(m)}`,
  },
  {
    key: "monthly_goal_days",
    metric: "goalDays",
    target: 20,
    title: (m: string) => `Reach your daily goal on 20 days in ${monthName(m)}`,
  },
  {
    key: "monthly_quests",
    metric: "quests",
    target: 30,
    title: (m: string) => `Complete 30 daily quests in ${monthName(m)}`,
  },
] as const satisfies readonly MonthlyChallengeDef[];

/** The key of any challenge in the rotation. */
export type MonthlyChallengeKey = (typeof MONTHLY_CHALLENGES)[number]["key"];

/** The learner's month ("YYYY-MM") at `instant` in `timeZone` (UTC for an unknown zone, as `dayKey`). */
export function monthKey(instant: Date, timeZone: string): string {
  return dayKey(instant, timeZone).slice(0, 7);
}

/** Year and 1-based month of a "YYYY-MM" key. */
function parts(month: string): { year: number; month: number } {
  return { year: Number(month.slice(0, 4)), month: Number(month.slice(5, 7)) };
}

/** Calendar days in `month` ("YYYY-MM"). */
export function daysInMonth(month: string): number {
  const p = parts(month);
  // Day 0 of the next month is the last day of this one.
  return new Date(Date.UTC(p.year, p.month, 0)).getUTCDate();
}

/** Days left in the month of local day `today` ("YYYY-MM-DD"), counting today: 1 on the last day. */
export function daysLeftInMonth(today: string): number {
  return daysInMonth(today.slice(0, 7)) - Number(today.slice(8, 10)) + 1;
}

/** English name of `month` ("YYYY-MM"), e.g. "December". */
export function monthName(month: string): string {
  const p = parts(month);
  return new Date(Date.UTC(p.year, p.month - 1, 1)).toLocaleDateString("en", { month: "long", timeZone: "UTC" });
}

/** The challenge for `month` ("YYYY-MM"): the rotation runs on across years, so it never depends on the learner. */
export function monthlyChallenge(month: string): (typeof MONTHLY_CHALLENGES)[number] {
  const p = parts(month);
  return MONTHLY_CHALLENGES[(p.year * 12 + p.month - 1) % MONTHLY_CHALLENGES.length]!;
}

/** The month's value of every metric. */
export type MonthlyActivity = Record<MonthlyMetric, number>;

/**
 * Rows the server loads for a month. The pure tally trusts the caller to pre-filter to the learner's own rows;
 * it keeps only the days of `month` itself. `questDays` has one local day per claimed quest.
 */
export type MonthRows = {
  days: { day: string; xp: number; sessions: number; goalMet: boolean }[];
  questDays: string[];
};

/** Reduce `rows` to the metrics for `month` ("YYYY-MM"). */
export function tallyMonth(rows: MonthRows, month: string): MonthlyActivity {
  const inMonth = (day: string) => day.slice(0, 7) === month;
  const days = rows.days.filter((d) => inMonth(d.day));
  return {
    xp: days.reduce((sum, d) => sum + d.xp, 0),
    sessions: days.reduce((sum, d) => sum + d.sessions, 0),
    goalDays: days.filter((d) => d.goalMet).length,
    quests: rows.questDays.filter(inMonth).length,
  };
}

/** Progress toward `def`, clamped to its target. */
export function monthlyProgress(
  def: Pick<MonthlyChallengeDef, "metric" | "target">,
  activity: MonthlyActivity,
): { progress: number; complete: boolean } {
  const progress = Math.min(activity[def.metric], def.target);
  return { progress, complete: progress >= def.target };
}
