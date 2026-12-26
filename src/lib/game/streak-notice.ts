/**
 * The streak notice on /learn: which one applies (pure, from the settled streak state) and its copy.
 *
 * `frozen`: freezes covered the days just missed. `ended`: the server judged the streak over today.
 * "Freezes kept" is the number held when the streak broke. Settlement runs first on every request and
 * inside a purchase, so every freeze bought today was bought after the break and is not counted.
 */
import { addDays, daysBetween, trailingFrozenDays, type FreezeState } from "./streak";

export type StreakNotice =
  { kind: "frozen"; days: number } | { kind: "ended"; length: number; missedDays: number; freezesKept: number };

/** How many days back `streakNoticeFor` needs frozen rows for (longer runs are unrealistic). */
export const FROZEN_NOTICE_WINDOW_DAYS = 7;

export function streakNoticeFor(
  state: Pick<FreezeState, "currentStreak" | "lastStreakDay" | "streakBrokenOn" | "streakFreezes">,
  today: string,
  frozenDays: readonly string[],
  freezesBoughtToday: number,
): StreakNotice | null {
  const { lastStreakDay } = state;
  if (state.currentStreak <= 0 || lastStreakDay === null || lastStreakDay === today) return null;
  if (state.streakBrokenOn === today) {
    return {
      kind: "ended",
      length: state.currentStreak,
      missedDays: daysBetween(lastStreakDay, today) - 1,
      freezesKept: Math.max(0, state.streakFreezes - freezesBoughtToday),
    };
  }
  const yesterday = addDays(today, -1);
  const days = trailingFrozenDays(frozenDays, yesterday);
  return days > 0 && lastStreakDay === yesterday ? { kind: "frozen", days } : null;
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

/** Learner-facing copy (spec §6). `streak` is the streak shown in the header. */
export function streakNoticeMessage(notice: StreakNotice, streak: number): string {
  if (notice.kind === "frozen") {
    const saved =
      notice.days === 1 ? `your ${streak}-day streak yesterday` : `your streak for the last ${notice.days} days`;
    return `A streak freeze saved ${saved}. Finish a lesson today to keep it going.`;
  }
  const head = `Your ${notice.length}-day streak ended.`;
  if (notice.freezesKept === 0) return `${head} A streak freeze from the shop protects a missed day.`;
  const still = notice.freezesKept === 1 ? "it is" : notice.freezesKept === 2 ? "both are" : "they are";
  return `${head} You missed ${plural(notice.missedDays, "day")} and had ${plural(notice.freezesKept, "freeze")}. Freezes are only used when they can save the streak, so ${still} still yours.`;
}
