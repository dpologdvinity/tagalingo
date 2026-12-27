/**
 * One achievement badge: tier, a progress bar toward the next tier and, once unlocked, the date the
 * latest tier was earned. Locked achievements read as a dashed outline, not a faded one, so their text
 * keeps full contrast. Shared by the achievements page and the profile card.
 */
import { StarIcon } from "@/components/icons";
import type { AchievementView } from "@/lib/game/achievements";

const date = (d: Date, timeZone: string): string =>
  d.toLocaleDateString("en", { day: "numeric", month: "short", year: "numeric", timeZone });

export function AchievementCard({ a, timeZone }: { a: AchievementView; timeZone: string }) {
  const unlocked = a.tier > 0;
  const pendingGems = a.pending.reduce((sum, p) => sum + p.gems, 0);
  const latest = a.unlockedAt[a.tier - 1] ?? null;
  return (
    <li
      className={`flex gap-3 rounded-2xl border-2 p-4 ${
        unlocked ? "border-mango bg-mango-soft" : "border-dashed border-line bg-surface"
      }`}
    >
      <StarIcon size={36} className={`shrink-0 ${unlocked ? "text-mango-deep" : "text-ink-soft"}`} />
      <div className="min-w-0 flex-1">
        <p className="flex flex-wrap items-baseline gap-x-2">
          <span className="font-display text-xl">{a.title}</span>
          <span lang="tl" className="text-sm italic text-ink-soft">
            {a.tagalog}
          </span>
        </p>
        <p className="text-sm text-ink-soft">
          {unlocked ? `Tier ${a.tier} of ${a.tiers}` : "Locked"}
          {latest && ` · unlocked ${date(latest, timeZone)}`}
          {unlocked && !latest && ` · ${pendingGems} gems arrive after your next lesson`}
        </p>
        <p className="mt-1">{a.goal}</p>
        <div className="mt-2 flex items-center gap-2">
          <div
            role="progressbar"
            aria-label={`${a.title} progress`}
            aria-valuemin={0}
            aria-valuemax={a.target}
            aria-valuenow={a.progress}
            aria-valuetext={a.complete ? "All tiers earned" : `${a.progress} of ${a.target}`}
            className="h-2.5 flex-1 overflow-hidden rounded-full bg-line"
          >
            <div
              className="h-full rounded-full bg-lagoon-bright"
              style={{ width: `${Math.min(100, (a.progress / a.target) * 100)}%` }}
            />
          </div>
          <span className="text-sm text-ink-soft">{a.complete ? "Done" : `${a.progress} / ${a.target}`}</span>
        </div>
      </div>
    </li>
  );
}
