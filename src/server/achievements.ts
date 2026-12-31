/**
 * Achievements on the server: records newly reached tiers as `AchievementUnlock` rows and pays their
 * gems through the ledger, keyed `achievement:<key>:<tier>`.
 *
 * `syncAchievementsInTx` runs inside a transaction that already holds `lockLearner` (lesson
 * completion, quest claims) and is the only writer. Page loads are read-only (`getAchievements`). It is
 * idempotent twice over: unlock rows use `createMany skipDuplicates` and the ledger
 * skips a key it has seen, so two racing syncs, or a retry, pay each tier once.
 *
 * The first completion or claim for an existing learner back-fills every tier their history already
 * earned, and pays all of it at once, on the results screen that celebrates it. That is deliberate: the payout is one-time and bounded by `CATALOGUE_GEMS`, and each
 * tier is something they genuinely did. Capping it would leave a learner with a badge but no gems.
 */
import "server-only";
import { db } from "@/lib/db";
import type { Prisma } from "@/generated/prisma/client";
import {
  achievementCredit,
  achievementCreditKey,
  achievementProgress,
  newlyReached,
  type AchievementKey,
  type AchievementView,
} from "@/lib/game/achievements";
import { dayKey } from "@/lib/game/streak";
import { loadAchievementStats } from "./achievement-stats";
import { creditGems } from "./gems";
import { syncMonthlyChallengeInTx, type MonthlyAward } from "./monthly";

/** A tier unlocked by one sync: answer-free, safe to send to the browser. */
export type UnlockedAchievement = { key: AchievementKey; title: string; tier: number; gems: number };

/**
 * Record and pay every tier the learner has reached but not yet been given. The caller holds the
 * learner lock and passes the balance as it stands in this transaction. The month's challenge is settled
 * first (`syncMonthlyChallengeInTx`), since every reward path already ends here.
 */
export async function syncAchievementsInTx(
  tx: Prisma.TransactionClient,
  learner: { id: string; gems: number; timezone: string },
  now: Date,
): Promise<{ unlocked: UnlockedAchievement[]; balance: number; monthly: MonthlyAward | null }> {
  const monthly = await syncMonthlyChallengeInTx(tx, learner, now);
  const user = { ...learner, gems: monthly.balance };
  const [stats, have] = await Promise.all([
    loadAchievementStats(tx, user.id, now),
    tx.achievementUnlock.findMany({ where: { userId: user.id }, select: { achievementKey: true, tier: true } }),
  ]);
  const fresh = newlyReached(stats, new Set(have.map((h) => `${h.achievementKey}:${h.tier}`)));
  if (fresh.length === 0) return { unlocked: [], balance: user.gems, monthly: monthly.award };

  await tx.achievementUnlock.createMany({
    data: fresh.map((r) => ({ userId: user.id, achievementKey: r.key, tier: r.tier, unlockedAt: now })),
    skipDuplicates: true,
  });
  const { balance, credited } = await creditGems(tx, user, dayKey(now, user.timezone), fresh.map(achievementCredit));
  // Report only tiers whose gems landed, so the results screen never celebrates an unpaid unlock.
  const paid = new Set(credited.map((c) => c.sourceKey));
  return {
    unlocked: fresh
      .filter((r) => paid.has(achievementCreditKey(r.key, r.tier)))
      .map(({ key, title, tier, gems }) => ({ key, title, tier, gems })),
    balance,
    monthly: monthly.award,
  };
}

/**
 * Every achievement's progress, unlock dates and pending tiers, for the achievements page and profile
 * card. Read-only: a page load never writes or pays. Tiers the stats have reached but no completion or
 * claim has recorded yet (a learner from before achievements, or a pattern mastered in an abandoned
 * lesson) are shown as reached with `pending` gems, paid by the next `completeAttempt` or `claimQuest`.
 */
export async function getAchievements(userId: string, now: Date = new Date()): Promise<AchievementView[]> {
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
  const pending = newlyReached(stats, new Set(rows.map((r) => `${r.achievementKey}:${r.tier}`)));
  return achievementProgress(stats, floor).map((p) => ({
    ...p,
    unlockedAt: Array.from(
      { length: p.tiers },
      (_, i) => rows.find((r) => r.achievementKey === p.key && r.tier === i + 1)?.unlockedAt ?? null,
    ),
    pending: pending.filter((r) => r.key === p.key).map(({ tier, gems }) => ({ tier, gems })),
  }));
}
