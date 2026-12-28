/**
 * Learner dashboard numbers: live hearts, visible streak, today's XP vs goal, weekly XP.
 */
import "server-only";
import { db } from "@/lib/db";
import { heartRefillMs } from "@/lib/env";
import { boostActive } from "@/lib/game/boost";
import { liveHearts, MAX_HEARTS } from "@/lib/game/hearts";
import { weekStartUtc } from "@/lib/game/league";
import { MAX_STREAK_FREEZES } from "@/lib/game/shop";
import { addDays, dayKey, visibleStreak } from "@/lib/game/streak";
import { FROZEN_NOTICE_WINDOW_DAYS, streakNoticeFor, type StreakNotice } from "@/lib/game/streak-notice";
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
  /** ISO end of the running Double XP boost, or null when none runs (the header chip counts down to it). */
  xpBoostUntil: string | null;
  /** What the settlement did to the streak today, for the notice on /learn (null when nothing to say). */
  streakNotice: StreakNotice | null;
};

export async function getLearnerStats(user: User, now = new Date()): Promise<LearnerStats> {
  const today = dayKey(now, user.timezone);
  const yesterday = addDays(today, -1);
  const [activity, weekly, frozenRows] = await Promise.all([
    db.dailyActivity.findUnique({ where: { userId_day: { userId: user.id, day: today } } }),
    db.xpEvent.aggregate({ where: { userId: user.id, createdAt: { gte: weekStartUtc(now) } }, _sum: { amount: true } }),
    db.streakFreezeUse.findMany({
      where: { userId: user.id, day: { gte: addDays(today, -FROZEN_NOTICE_WINDOW_DAYS), lte: yesterday } },
      select: { day: true },
    }),
  ]);
  // Freezes bought today came after any break judged today (settlement runs first), so the notice excludes them.
  const freezesBoughtToday =
    user.streakBrokenOn === today
      ? await db.gemTransaction.count({ where: { userId: user.id, reason: "STREAK_FREEZE", day: today } })
      : 0;
  const streakNotice = streakNoticeFor(
    user,
    today,
    frozenRows.map((r) => r.day),
    freezesBoughtToday,
  );
  const streakSafeToday = user.lastStreakDay === today;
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
    xpBoostUntil: boostActive(user.xpBoostUntil, now) ? user.xpBoostUntil.toISOString() : null,
    streakNotice,
  };
}
