/**
 * Achievements: every badge with its tier, progress toward the next tier and unlock date. Loading the
 * page first syncs, so tiers reached since the last lesson (or before achievements existed) are
 * recorded and paid, and listed at the top.
 */
import type { Metadata } from "next";
import Link from "next/link";
import { AchievementCard } from "@/components/achievement-card";
import { GemIcon } from "@/components/icons";
import { getAchievements } from "@/server/achievements";
import { requireUser } from "@/server/session";

export const metadata: Metadata = { title: "Achievements" };

export default async function AchievementsPage() {
  const user = await requireUser();
  const { achievements, justUnlocked } = await getAchievements(user.id);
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

      {justUnlocked.length > 0 && (
        <section
          aria-labelledby="just-unlocked"
          className="rounded-3xl border-2 border-mango bg-mango-soft p-4"
          data-testid="just-unlocked"
        >
          <h2 id="just-unlocked" className="font-display text-xl">
            New achievements
          </h2>
          <ul className="mt-2 space-y-1">
            {justUnlocked.map((u) => (
              <li key={`${u.key}:${u.tier}`} className="flex justify-between gap-3">
                <span>
                  {u.title}, tier {u.tier}
                </span>
                <span className="inline-flex items-center gap-1 font-bold text-lagoon">
                  <GemIcon size={16} className="text-lagoon-bright" />+{u.gems} gems
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}

      <ul className="grid gap-3 md:grid-cols-2">
        {achievements.map((a) => (
          <AchievementCard key={a.key} a={a} timeZone={user.timezone} />
        ))}
      </ul>

      <Link href="/profile" className="inline-block font-bold text-lagoon hover:underline">
        Back to your profile
      </Link>
    </div>
  );
}
