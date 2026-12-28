/**
 * When a daily reminder is due (pure; the sender in `lib/reminders/run.ts` asks this for every subscribed learner).
 *
 * A learner picks a time of day, stored as minutes after local midnight in their own timezone. The reminder is due
 * at or after that time, once per local calendar day, and only while today's daily XP goal is unmet. Times are read
 * off the local wall clock, so DST needs no special case: on a spring-forward day a skipped time (02:30) is simply
 * passed at 03:00, and on a fall-back day the repeated hour is caught by the once-a-day rule.
 *
 * `MIN_REMINDER_GAP_MS` backs that rule up: changing timezone can make "today" a new local day only hours after the
 * last reminder, and the learner still gets no more than one in that stretch.
 *
 * A reminder's copy is about today ("finish a lesson before midnight"), so it must never arrive tomorrow. The push
 * service holds it for `reminderTtlSeconds` (at most 4 hours, never past local midnight), and in the last
 * `MIN_PUSH_TTL_SECONDS` of the day it isn't sent at all. Times stop at 23:00 so the scheduler, which runs every
 * 15 minutes but can be late, always gets a chance before midnight.
 */
import { dayKey, startOfLocalDay } from "@/lib/game/streak";

/** 19:00, the default reminder time. */
export const DEFAULT_REMINDER_MINUTES = 19 * 60;

/** 23:00, the latest reminder time a learner can pick. */
export const LATEST_REMINDER_MINUTES = 23 * 60;

/**
 * The shortest time between two reminders, whatever the calendar says. The cost: after moving the time much earlier
 * (23:00 yesterday, 07:00 today) today's reminder waits until 12 hours after yesterday's.
 */
export const MIN_REMINDER_GAP_MS = 12 * 3_600_000;

/** The longest a push service holds a reminder for an offline device. */
export const MAX_PUSH_TTL_SECONDS = 4 * 3600;

/** Below this much time to local midnight, today's reminder is skipped rather than sent with a uselessly short life. */
export const MIN_PUSH_TTL_SECONDS = 10 * 60;

/** "HH:MM" (24-hour, as `<input type="time">` submits it) to minutes after midnight; null when malformed or after 23:00. */
export function parseReminderTime(value: string): number | null {
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(value);
  const minutes = match ? Number(match[1]) * 60 + Number(match[2]) : null;
  return minutes !== null && minutes <= LATEST_REMINDER_MINUTES ? minutes : null;
}

/**
 * How long the push service may hold a reminder sent at `now`: `MAX_PUSH_TTL_SECONDS`, or less so it expires at the
 * learner's local midnight. Today's start plus 25 hours is always inside tomorrow (days are 23 to 25 hours long), so
 * tomorrow's start is found from it, DST-safe.
 */
export function reminderTtlSeconds(now: Date, timeZone: string): number {
  const today = startOfLocalDay(now, timeZone);
  const tomorrow = startOfLocalDay(new Date(today.getTime() + 25 * 3_600_000), timeZone);
  return Math.min(MAX_PUSH_TTL_SECONDS, Math.floor((tomorrow.getTime() - now.getTime()) / 1000));
}

/** Minutes after midnight to "HH:MM". */
export function formatReminderTime(minutes: number): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${pad(Math.floor(minutes / 60))}:${pad(minutes % 60)}`;
}

/** Minutes after local midnight on the wall clock of `timeZone` (UTC for an unknown zone, as `dayKey` does). */
export function localMinutes(instant: Date, timeZone: string): number {
  const options = { hour: "2-digit", minute: "2-digit", hourCycle: "h23" } as const;
  let fmt: Intl.DateTimeFormat;
  try {
    fmt = new Intl.DateTimeFormat("en-GB", { ...options, timeZone });
  } catch {
    fmt = new Intl.DateTimeFormat("en-GB", { ...options, timeZone: "UTC" });
  }
  const part = (type: "hour" | "minute") => Number(fmt.formatToParts(instant).find((p) => p.type === type)?.value);
  // `% 24` guards engines that print midnight as 24 despite h23.
  return (part("hour") % 24) * 60 + part("minute");
}

export type ReminderCheck = {
  now: Date;
  timeZone: string;
  /** The learner's chosen time, minutes after local midnight. */
  reminderMinutes: number;
  /** When the last reminder was claimed, or null if never. */
  lastReminderAt: Date | null;
  /** XP earned today (the learner's local day) and the daily goal it is measured against. */
  todayXp: number;
  dailyGoalXp: number;
};

export type ReminderDecision =
  | { send: true; today: string }
  | { send: false; reason: "too-early" | "too-late" | "goal-met" | "sent-today" | "too-soon" };

/** Whether to send the daily reminder at `now`; `today` is the learner's local day when it is due. */
export function reminderDecision(check: ReminderCheck): ReminderDecision {
  const { now, timeZone, lastReminderAt } = check;
  const today = dayKey(now, timeZone);
  if (localMinutes(now, timeZone) < check.reminderMinutes) return { send: false, reason: "too-early" };
  if (reminderTtlSeconds(now, timeZone) < MIN_PUSH_TTL_SECONDS) return { send: false, reason: "too-late" };
  if (check.todayXp >= check.dailyGoalXp) return { send: false, reason: "goal-met" };
  if (lastReminderAt) {
    if (dayKey(lastReminderAt, timeZone) === today) return { send: false, reason: "sent-today" };
    if (now.getTime() - lastReminderAt.getTime() < MIN_REMINDER_GAP_MS) return { send: false, reason: "too-soon" };
  }
  return { send: true, today };
}
