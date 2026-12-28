/**
 * What a daily reminder says (pure). The title is a short Tagalog line, rotating by day; the body opens with its
 * English meaning and then one true sentence about the learner's streak:
 *
 *  - `start`: no streak to keep (none yet, or it has ended). An invitation, nothing about what was lost.
 *  - `goal`: a lesson today already kept the streak; the daily goal is still short.
 *  - `covered`: the streak needs a lesson today, but a held freeze would cover the day if it is missed.
 *  - `saver`: the streak needs a lesson today and no freeze covers it, so it says so (once a day, like any reminder).
 *
 * The stored streak may be unsettled (settlement runs lazily on the learner's next request), so the rule from
 * `settleStreak` is previewed first: freezes about to be spent on days already missed don't count for today.
 * Nothing is written.
 */
import { addDays, daysBetween, settleStreak, visibleStreak, type FreezeState } from "@/lib/game/streak";

/** Rotating titles and their English meaning, which starts the body so learners read both. */
export const REMINDER_LINES = [
  { tagalog: "Tara, mag-aral tayo!", english: "Let’s study!" },
  { tagalog: "Kaya mo ’yan!", english: "You can do it!" },
  { tagalog: "Oras na para mag-aral!", english: "It’s time to study!" },
  { tagalog: "Halika, magsanay tayo!", english: "Come on, let’s practise!" },
  { tagalog: "Saglit lang ito!", english: "This only takes a moment!" },
] as const;

export type ReminderContext = {
  /** The learner's local day. */
  today: string;
  streak: Pick<FreezeState, "currentStreak" | "longestStreak" | "lastStreakDay" | "streakFreezes" | "streakBrokenOn">;
  todayXp: number;
  dailyGoalXp: number;
};

export type ReminderKind = "start" | "goal" | "covered" | "saver";

/** The notification the service worker shows; `url` is where a click takes the learner. */
export type ReminderMessage = { kind: ReminderKind; title: string; body: string; url: "/learn" };

/** A fixed day the rotation counts from, so every learner sees the same line on the same local date. */
const ROTATION_EPOCH = "2026-01-01";

function lineFor(today: string) {
  const n = REMINDER_LINES.length;
  return REMINDER_LINES[((daysBetween(ROTATION_EPOCH, today) % n) + n) % n];
}

export function reminderMessage({ today, streak, todayXp, dailyGoalXp }: ReminderContext): ReminderMessage {
  const settled = settleStreak(streak, today);
  const state = settled.kind === "bridged" ? settled.state : streak;
  // A timezone change westwards can leave the streak's last day after today; it still counts as kept today.
  const keptToday = state.lastStreakDay !== null && state.lastStreakDay >= today && state.currentStreak > 0;
  const days = keptToday ? state.currentStreak : visibleStreak(state, today);
  const line = lineFor(today);
  const message = (kind: ReminderKind, sentence: string): ReminderMessage => ({
    kind,
    title: line.tagalog,
    body: `${line.english} ${sentence}`,
    url: "/learn",
  });

  if (days === 0) return message("start", "A short lesson starts a new streak.");
  if (keptToday) {
    const remaining = Math.max(1, dailyGoalXp - todayXp);
    return message("goal", `Your ${days}-day streak is safe today. ${remaining} more XP reaches your daily goal.`);
  }
  // Otherwise the streak's last day is yesterday: today is the day to keep it.
  if (state.lastStreakDay === addDays(today, -1) && state.streakFreezes > 0) {
    return message(
      "covered",
      `Your ${days}-day streak is waiting. If today gets away from you, a streak freeze will cover it.`,
    );
  }
  return message(
    "saver",
    `No streak freeze covers today, so finish a lesson before midnight to keep your ${days}-day streak.`,
  );
}
