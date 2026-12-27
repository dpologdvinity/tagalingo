/**
 * Test-only helper (integration tests; never imported by app code): record every achievement tier as
 * already unlocked, without paying gems. Rewards tests that assert exact gem totals use it so a
 * first perfect lesson (Sharpshooter) does not add gems they are not about.
 */
import { db } from "@/lib/db";
import { ACHIEVEMENTS } from "@/lib/game/achievements";

export async function unlockAllAchievementsSilently(userId: string): Promise<void> {
  await db.achievementUnlock.createMany({
    data: ACHIEVEMENTS.flatMap((a) => a.tiers.map((_, i) => ({ userId, achievementKey: a.key, tier: i + 1 }))),
    skipDuplicates: true,
  });
}
