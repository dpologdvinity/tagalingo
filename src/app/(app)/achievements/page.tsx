/**
 * Achievements: every badge with its tier, progress toward the next tier and unlock date. Read-only:
 * tiers reached but not yet recorded show as reached, and their gems arrive with the next lesson or claim.
 */
import type { Metadata } from "next";
import Link from "next/link";
import { AchievementCard } from "@/components/achievement-card";
import { getAchievements } from "@/server/achievements";
import { requireUser } from "@/server/session";

export const metadata: Metadata = { title: "Achievements" };

export default async function AchievementsPage() {
  const user = await requireUser();
  const achievements = await getAchievements(user.id);
  const pendingGems = achievements.reduce((sum, a) => sum + a.pending.reduce((s, p) => s + p.gems, 0), 0);
  const earned = achievements.reduce((sum, a) => sum + a.tier, 0);
  const total = achievements.reduce((sum, a) => sum + a.tiers, 0);
  return (
    <div className="space-y-6">
      <header>
        <h1 className="font-display text-4xl">Achievements</h1>
        <p className="text-ink-soft">
          {earned} of {total} tiers earned. Each one pays gems.
        </p>
      </header>

      {pendingGems > 0 && (
        <p className="rounded-3xl border-2 border-mango bg-mango-soft p-4" data-testid="pending-gems">
          You have earned {pendingGems} gems of achievements already. They are added when you finish your next lesson or
          claim a quest.
        </p>
      )}

      <ul className="grid gap-3 md:grid-cols-2">
        {achievements.map((a) => (
          <AchievementCard key={a.key} a={a} timeZone={user.timezone} />
        ))}
      </ul>

      <Link href="/profile" className="inline-block font-bold text-lagoon-fg hover:underline">
        Back to your profile
      </Link>
    </div>
  );
}
