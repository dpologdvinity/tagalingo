/**
 * Achievements on the server: records newly reached tiers as `AchievementUnlock` rows and pays their
 * gems through the ledger, keyed `achievement:<key>:<tier>`.
 *
 * `syncAchievementsInTx` runs inside a transaction that already holds `lockLearner` (lesson
 * completion, quest claims); `syncAchievements` takes the lock itself (profile and achievements page
 * loads). Both are idempotent twice over: unlock rows use `createMany skipDuplicates` and the ledger
 * skips a key it has seen, so two racing syncs, or a retry, pay each tier once.
 *
 * First sync for an existing learner back-fills every tier their history already earned, and pays all
 * of it at once. That is deliberate: the payout is one-time and bounded by `CATALOGUE_GEMS`, and each
 * tier is something they genuinely did. Capping it would leave a learner with a badge but no gems.
 */
import "server-only";
import { db } from "@/lib/db";
import type { Prisma } from "@/generated/prisma/client";
import {
  achievementCredit,
  achievementProgress,
  newlyReached,
  type AchievementKey,
  type AchievementProgress,
} from "@/lib/game/achievements";
import { dayKey } from "@/lib/game/streak";
import { loadAchievementStats } from "./achievement-stats";
import { creditGems } from "./gems";
import { lockLearner } from "./lock";

/** A tier unlocked by one sync: answer-free, safe to send to the browser. */
export type UnlockedAchievement = { key: AchievementKey; title: string; tier: number; gems: number };

/**
 * Record and pay every tier the learner has reached but not yet been given. The caller holds the
 * learner lock and passes the balance as it stands in this transaction.
 */
export async function syncAchievementsInTx(
  tx: Prisma.TransactionClient,
  user: { id: string; gems: number; timezone: string },
  now: Date,
): Promise<{ unlocked: UnlockedAchievement[]; balance: number }> {
  const [stats, have] = await Promise.all([
    loadAchievementStats(tx, user.id, now),
    tx.achievementUnlock.findMany({ where: { userId: user.id }, select: { achievementKey: true, tier: true } }),
  ]);
  const fresh = newlyReached(stats, new Set(have.map((h) => `${h.achievementKey}:${h.tier}`)));
  if (fresh.length === 0) return { unlocked: [], balance: user.gems };

  await tx.achievementUnlock.createMany({
    data: fresh.map((r) => ({ userId: user.id, achievementKey: r.key, tier: r.tier, unlockedAt: now })),
    skipDuplicates: true,
  });
  const { balance } = await creditGems(tx, user, dayKey(now, user.timezone), fresh.map(achievementCredit));
  return {
    unlocked: fresh.map(({ key, title, tier, gems }) => ({ key, title, tier, gems })),
    balance,
  };
}

/** Lock the learner and sync; returns what this call unlocked. */
export async function syncAchievements(userId: string, now: Date = new Date()): Promise<UnlockedAchievement[]> {
  return db.$transaction(async (tx) => {
    await lockLearner(tx, userId);
    const user = await tx.user.findUniqueOrThrow({
      where: { id: userId },
      select: { id: true, gems: true, timezone: true },
    });
    return (await syncAchievementsInTx(tx, user, now)).unlocked;
  });
}

/** An achievement with when each of its tiers was unlocked. */
export type AchievementView = AchievementProgress & { unlockedAt: (Date | null)[] };

/** Sync, then every achievement's progress and unlock dates, for the achievements page and profile card. */
export async function getAchievements(
  userId: string,
  now: Date = new Date(),
): Promise<{ achievements: AchievementView[]; justUnlocked: UnlockedAchievement[] }> {
  const justUnlocked = await syncAchievements(userId, now);
  const [stats, rows] = await Promise.all([
    loadAchievementStats(db, userId, now),
    db.achievementUnlock.findMany({
      where: { userId },
      select: { achievementKey: true, tier: true, unlockedAt: true },
    }),
  ]);
  const floor: Partial<Record<AchievementKey, number>> = {};
  for (const r of rows) {
    const key = r.achievementKey as AchievementKey;
    floor[key] = Math.max(floor[key] ?? 0, r.tier);
  }
  const achievements = achievementProgress(stats, floor).map((p) => ({
    ...p,
    unlockedAt: Array.from(
      { length: p.tiers },
      (_, i) => rows.find((r) => r.achievementKey === p.key && r.tier === i + 1)?.unlockedAt ?? null,
    ),
  }));
  return { achievements, justUnlocked };
}
