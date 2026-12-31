/**
 * The month's challenge on /learn: its goal, a progress bar, the days left in the learner's local month and
 * the reward. It pays itself (gems and a badge) the moment a lesson, round or quest claim completes it, so
 * there is no claim button; once earned the card says so and points at the badge on the profile.
 */
import Link from "next/link";
import { GemIcon, StarIcon } from "@/components/icons";
import type { MonthlyChallengeView } from "@/server/monthly";

export function MonthlyChallenge({
  challenge,
  username,
}: {
  challenge: MonthlyChallengeView;
  username: string | null;
}) {
  const { title, progress, target, daysLeft, earned } = challenge;
  return (
    <section aria-labelledby="monthly-challenge" className="mb-6 rounded-3xl border-2 border-mango bg-mango-soft p-4">
      <div className="flex items-start gap-3">
        <StarIcon size={36} className="shrink-0 text-mango-fg" />
        <div className="min-w-0 flex-1">
          <h2 id="monthly-challenge" className="font-display text-xl">
            {challenge.monthName} challenge
          </h2>
          <p className="font-bold">{title}</p>
        </div>
      </div>
      <div className="mt-3 flex items-center gap-2">
        <div
          role="progressbar"
          aria-label={title}
          aria-valuemin={0}
          aria-valuemax={target}
          aria-valuenow={progress}
          className="h-3 flex-1 overflow-hidden rounded-full bg-surface"
        >
          <div
            className="h-full rounded-full bg-mango-deep"
            style={{ width: `${Math.min(100, (progress / target) * 100)}%` }}
          />
        </div>
        <span className="text-sm font-bold">
          {progress.toLocaleString("en")} / {target.toLocaleString("en")}
        </span>
      </div>
      {earned ? (
        <p className="mt-2 font-bold">
          Done! You earned {challenge.gems} gems and the {challenge.monthName} badge.{" "}
          {username && (
            <Link href={`/u/${username}`} className="underline">
              See your badges
            </Link>
          )}
        </p>
      ) : (
        <p className="mt-2 flex flex-wrap items-center gap-x-3 text-sm">
          <span className="font-bold">
            {daysLeft} {daysLeft === 1 ? "day" : "days"} left
          </span>
          <span className="inline-flex items-center gap-1 font-bold">
            <GemIcon size={14} className="text-mango-fg" />
            {challenge.gems} gems and a badge
          </span>
        </p>
      )}
    </section>
  );
}
