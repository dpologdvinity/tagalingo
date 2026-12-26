/**
 * Learner dashboard numbers: live hearts, visible streak, today's XP vs goal, weekly XP.
 */
import "server-only";
import { db } from "@/lib/db";
import { heartRefillMs } from "@/lib/env";
import { liveHearts, MAX_HEARTS } from "@/lib/game/hearts";
import { weekStartUtc } from "@/lib/game/league";
import { MAX_STREAK_FREEZES } from "@/lib/game/shop";
import { addDays, dayKey, daysBetween, trailingFrozenDays, visibleStreak } from "@/lib/game/streak";
import type { User } from "@/generated/prisma/client";
import { canReview } from "@/lib/roles";

export type LearnerStats = {
  name: string;
  hearts: number;
  maxHearts: number;
  /** ISO timestamp of the next heart refill, or null when full. */
  nextHeartAt: string | null;
  streak: number;
  /** True when a lesson has already been completed today (streak is safe). */
  streakSafeToday: boolean;
  todayXp: number;
  dailyGoalXp: number;
  weeklyXp: number;
  totalXp: number;
  avatarHue: number;
  isReviewer: boolean;
  gems: number;
  streakFreezes: number;
  maxStreakFreezes: number;
  /** What the settlement did to the streak today, for the notice on /learn (null when nothing to say). */
  streakNotice: StreakNotice | null;
};

/** `frozen`: freezes covered the last `days` days; `ended`: the streak was judged over today. */
export type StreakNotice =
  { kind: "frozen"; days: number } | { kind: "ended"; length: number; missedDays: number; freezesKept: number };

export async function getLearnerStats(user: User, now = new Date()): Promise<LearnerStats> {
  const today = dayKey(now, user.timezone);
  const yesterday = addDays(today, -1);
  const [activity, weekly, frozenRows] = await Promise.all([
    db.dailyActivity.findUnique({ where: { userId_day: { userId: user.id, day: today } } }),
    db.xpEvent.aggregate({ where: { userId: user.id, createdAt: { gte: weekStartUtc(now) } }, _sum: { amount: true } }),
    db.streakFreezeUse.findMany({
      where: { userId: user.id, day: { gte: addDays(today, -MAX_STREAK_FREEZES), lte: yesterday } },
      select: { day: true },
    }),
  ]);
  const streakSafeToday = user.lastStreakDay === today;
  let streakNotice: StreakNotice | null = null;
  if (!streakSafeToday && user.currentStreak > 0 && user.lastStreakDay) {
    if (user.streakBrokenOn === today) {
      streakNotice = {
        kind: "ended",
        length: user.currentStreak,
        missedDays: daysBetween(user.lastStreakDay, today) - 1,
        freezesKept: user.streakFreezes,
      };
    } else {
      const days = trailingFrozenDays(
        frozenRows.map((r) => r.day),
        yesterday,
      );
      if (days > 0 && user.lastStreakDay === yesterday) streakNotice = { kind: "frozen", days };
    }
  }
  const hearts = liveHearts(user, now, heartRefillMs());
  return {
    name: user.name,
    hearts: hearts.hearts,
    maxHearts: MAX_HEARTS,
    nextHeartAt: hearts.nextHeartAt?.toISOString() ?? null,
    streak: visibleStreak(user, today),
    streakSafeToday,
    todayXp: activity?.xp ?? 0,
    dailyGoalXp: user.dailyGoalXp,
    weeklyXp: weekly._sum.amount ?? 0,
    totalXp: user.totalXp,
    avatarHue: user.avatarHue,
    isReviewer: canReview(user),
    gems: user.gems,
    streakFreezes: user.streakFreezes,
    maxStreakFreezes: MAX_STREAK_FREEZES,
    streakNotice,
  };
}
