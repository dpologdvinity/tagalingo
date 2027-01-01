/**
 * Friend streaks: two mutual friends keep a shared count of days on which both reached their daily goal.
 * Pure; the server (`src/server/friend-streaks.ts`) loads each friend's goal days and persists the result.
 *
 * The day rule. Each friend lives by their own local calendar (`dayKey` in their own timezone, as their own
 * streak does). Day D counts when both friends reached their daily goal on their own date D: a friend in
 * Manila and one in Los Angeles both need a goal day labelled 1 January, even though those two days only
 * overlap for a few hours. Days count in order, so a streak waits on D until D is settled:
 *   - D counts as soon as both have reached their goal on it;
 *   - D is missed as soon as one friend's own D is over (their local today is later) without their goal;
 *   - otherwise D is still running for whoever hasn't reached it, and the streak waits.
 * A missed day ends the streak. Until the first day has counted (length 0) nothing is lost by a miss, so the
 * start simply moves to the first day both friends can still make.
 *
 * Streak freezes do not protect friend streaks. A freeze is bought by one learner, for their own streak; a
 * friend streak is a promise to practise together, and letting one friend's freeze carry the other through
 * would make it unclear whose item protects whom. Duolingo's freezes don't protect friend streaks by default
 * either. So only real goal days are passed in: a day a freeze bridged is, for a friend streak, a missed day.
 *
 * Days are "YYYY-MM-DD" strings that compare lexicographically, so DST never needs a special case.
 *
 * A timezone change moves a friend's calendar with it, as it does for their own streak: moving east by more
 * than a day skips a local date (a missed day, so the streak ends), and moving west repeats one, on which a
 * goal still counts if that day hasn't been settled yet.
 */
import { addDays } from "./streak";

/** Most active friend streaks per learner, counting the invites they have sent and are waiting on. */
export const MAX_FRIEND_STREAKS = 5;

/**
 * A friend streak's stored progress: `length` days counted, the last of them `lastDay` (null before the first),
 * and `startDay`, the first day that may count.
 */
export type FriendStreakState = { length: number; lastDay: string | null; startDay: string };

/** One friend as the rule sees them: their local today and the local days they reached their daily goal. */
export type FriendSide = { today: string; goalDays: ReadonlySet<string> };

/** The result of settling: the new state, whether a missed day ended the streak, and whether anything changed. */
export type FriendSettlement = { state: FriendStreakState; ended: boolean; changed: boolean };

/** The first day of a streak accepted when the friends' local days are `todayA` and `todayB`: the earlier one. */
export function friendStreakStartDay(todayA: string, todayB: string): string {
  return todayA < todayB ? todayA : todayB;
}

/** The next day the streak needs both friends to reach their goal on. */
function nextDay(state: FriendStreakState): string {
  return state.lastDay === null ? state.startDay : addDays(state.lastDay, 1);
}

/**
 * Walk forward from the next day to count (see the module header). Idempotent: a settled state comes back
 * unchanged. On `ended`, `state` is the streak as it stood, for a message about what was lost.
 */
export function settleFriendStreak(state: FriendStreakState, a: FriendSide, b: FriendSide): FriendSettlement {
  let next = { ...state };
  let changed = false;
  for (;;) {
    const day = nextDay(next);
    const aDone = a.goalDays.has(day);
    const bDone = b.goalDays.has(day);
    if (aDone && bDone) {
      next = { ...next, length: next.length + 1, lastDay: day };
      changed = true;
      continue;
    }
    const missed = (!aDone && day < a.today) || (!bDone && day < b.today);
    if (!missed) return { state: next, ended: false, changed };
    if (next.length > 0) return { state: next, ended: true, changed: true };
    next = { ...next, startDay: addDays(day, 1) };
    changed = true;
  }
}

/** The day the streak is waiting on, and which friend has reached their goal on it. */
export function friendStreakDay(
  state: FriendStreakState,
  a: FriendSide,
  b: FriendSide,
): { day: string; aDone: boolean; bDone: boolean } {
  const day = nextDay(state);
  return { day, aDone: a.goalDays.has(day), bDone: b.goalDays.has(day) };
}

/** Free slots for a learner with `active` friend streaks and `sentPending` invites still unanswered. */
export function friendStreakSlotsFree(used: { active: number; sentPending: number }): number {
  return Math.max(0, MAX_FRIEND_STREAKS - used.active - used.sentPending);
}

/** What the friends screen needs to describe one streak from the viewer's side (`today` is the viewer's local day). */
export type FriendStreakStatusInput = {
  length: number;
  /** The day the streak is waiting on (`friendStreakDay`). */
  day: string;
  today: string;
  youDone: boolean;
  friendDone: boolean;
  /** The viewer reached their goal on their own today. */
  youToday: boolean;
};

/** "1 January" for a "YYYY-MM-DD" day. */
const dayLabel = (day: string) =>
  new Date(`${day}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "long", timeZone: "UTC" });

/**
 * One line on whose turn it is, from the viewer's side. The waiting day is not always the viewer's today when
 * the friends are on different dates: a viewer a day ahead is told their own today still needs its goal, and a
 * viewer a day behind, whose today already counted, is not told it is their turn.
 */
export function friendStreakStatus(s: FriendStreakStatusInput, friend: string): string {
  if (s.day > s.today) return "Today counted. Reach your goal tomorrow to keep it going.";
  if (s.day < s.today) {
    const today = s.youToday ? "You’ve reached today’s goal too." : "Reach your goal today too.";
    return `Waiting for ${friend} to reach their goal on their ${dayLabel(s.day)}. ${today}`;
  }
  if (s.youDone) return `You’ve reached today’s goal. Waiting for ${friend}.`;
  if (s.friendDone) return `${friend} has reached their goal. Your turn!`;
  return s.length === 0
    ? "Both reach your daily goal on the same day to start it."
    : "Both reach your daily goal to keep it.";
}
