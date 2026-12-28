/**
 * Daily quests on /learn: three rows (easy, medium, hard) with a progress bar, the reward and a
 * Claim button once complete. Server component; the claim button is the only client part.
 */
import { GemIcon } from "@/components/icons";
import { BOOST } from "@/lib/game/boost";
import type { QuestView } from "@/server/quests";
import { ClaimButton } from "./claim-button";

export function QuestsPanel({ quests, soundEffects }: { quests: QuestView[]; soundEffects: boolean }) {
  return (
    <section
      id="quests"
      aria-labelledby="daily-quests"
      className="mb-6 scroll-mt-20 rounded-3xl border-2 border-line bg-surface p-4"
    >
      <h2 id="daily-quests" className="font-display text-xl">
        Daily quests
      </h2>
      <p className="text-sm text-ink-soft">Claim all three for {BOOST.questMinutes} minutes of Double XP.</p>
      <ul className="mt-3 space-y-4">
        {quests.map((q) => (
          <li key={q.key} className="flex items-center gap-3">
            <div className="min-w-0 flex-1">
              <p className="font-bold">{q.title}</p>
              <div className="mt-1.5 flex items-center gap-2">
                <div
                  role="progressbar"
                  aria-label={q.title}
                  aria-valuemin={0}
                  aria-valuemax={q.target}
                  aria-valuenow={q.progress}
                  className="h-2.5 flex-1 overflow-hidden rounded-full bg-line"
                >
                  <div
                    className="h-full rounded-full bg-lagoon-bright"
                    style={{ width: `${Math.min(100, (q.progress / q.target) * 100)}%` }}
                  />
                </div>
                <span className="text-sm text-ink-soft">
                  {q.progress} / {q.target}
                </span>
              </div>
              <p className="mt-1 inline-flex items-center gap-1 text-sm font-bold text-lagoon-fg">
                <GemIcon size={14} className="text-lagoon-bright" />
                {q.gems} gems
              </p>
            </div>
            {(q.complete || q.claimed) && (
              <ClaimButton questKey={q.key} claimed={q.claimed} soundEffects={soundEffects} />
            )}
          </li>
        ))}
      </ul>
      <p className="mt-4 text-sm text-ink-soft">New quests at midnight.</p>
    </section>
  );
}
