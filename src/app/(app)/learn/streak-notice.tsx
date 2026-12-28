/**
 * Streak notice at the top of /learn: tells the learner when a streak freeze saved their streak
 * yesterday, or when the streak ended (and that unused freezes were kept). Rendered by the server
 * from `LearnerStats.streakNotice`; a polite `role="status"` region. The decision and copy are pure
 * and tested in `src/lib/game/streak-notice.ts`.
 */
import Link from "next/link";
import { FreezeIcon } from "@/components/icons";
import { streakNoticeMessage, type StreakNotice as Notice } from "@/lib/game/streak-notice";

export function StreakNotice({ notice, streak }: { notice: Notice; streak: number }) {
  return (
    <div
      role="status"
      className="mb-6 flex items-start gap-3 rounded-3xl border-2 border-lagoon-bright bg-lagoon-soft p-4"
    >
      <FreezeIcon size={28} className="mt-0.5 shrink-0 text-lagoon-bright" />
      <p>
        {streakNoticeMessage(notice, streak)}
        {notice.kind === "ended" && notice.freezesKept === 0 && (
          <>
            {" "}
            <Link href="/shop" className="font-bold text-lagoon-fg hover:underline">
              Open the shop
            </Link>
          </>
        )}
      </p>
    </div>
  );
}
