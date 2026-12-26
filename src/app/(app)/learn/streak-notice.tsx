/**
 * Streak notice at the top of /learn: tells the learner when a streak freeze saved their streak
 * yesterday, or when the streak ended (and that unused freezes were kept). Rendered by the server
 * from `LearnerStats.streakNotice`; a polite `role="status"` region.
 */
import Link from "next/link";
import { FreezeIcon } from "@/components/icons";
import { freezeCount } from "@/lib/game/shop";
import type { StreakNotice as Notice } from "@/server/learner";

function message(notice: Notice, streak: number): string {
  if (notice.kind === "frozen") {
    const when = notice.days === 1 ? "yesterday" : `for the last ${notice.days} days`;
    return notice.days === 1
      ? `A streak freeze saved your ${streak}-day streak ${when}. Finish a lesson today to keep it going.`
      : `A streak freeze saved your streak ${when}. Finish a lesson today to keep it going.`;
  }
  const days = `${notice.missedDays} day${notice.missedDays === 1 ? "" : "s"}`;
  if (notice.freezesKept === 0) {
    return `Your ${notice.length}-day streak ended. A streak freeze from the shop protects a missed day.`;
  }
  const kept =
    notice.freezesKept === 1
      ? "it is still yours"
      : notice.freezesKept === 2
        ? "both are still yours"
        : "they are still yours";
  return `Your ${notice.length}-day streak ended. You missed ${days} and had ${freezeCount(notice.freezesKept).replace("streak ", "")}. Freezes are only used when they can save the streak, so ${kept}.`;
}

export function StreakNotice({ notice, streak }: { notice: Notice; streak: number }) {
  return (
    <div
      role="status"
      className="mb-6 flex items-start gap-3 rounded-3xl border-2 border-lagoon-bright bg-lagoon-soft p-4"
    >
      <FreezeIcon size={28} className="mt-0.5 shrink-0 text-lagoon-bright" />
      <p>
        {message(notice, streak)}
        {notice.kind === "ended" && notice.freezesKept === 0 && (
          <>
            {" "}
            <Link href="/shop" className="font-bold text-lagoon hover:underline">
              Open the shop
            </Link>
          </>
        )}
      </p>
    </div>
  );
}
