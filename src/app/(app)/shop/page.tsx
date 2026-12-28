/**
 * Shop: spend gems on streak freezes and heart refills, see how gems are earned and the last ten
 * ledger rows. Each item is a plain form (works without JavaScript); `requestId` is generated per
 * server render so a double submit of one render charges once and a new render gets a new id.
 */
import type { Metadata } from "next";
import { BoltIcon, FreezeIcon, GemIcon, HeartIcon } from "@/components/icons";
import { BoostChip } from "@/components/stats";
import { Card } from "@/components/ui";
import { BOOST } from "@/lib/game/boost";
import { GEM_REASON_LABEL, GEM_RULES, STREAK_MILESTONES } from "@/lib/game/gems";
import { QUEST_GEMS } from "@/lib/game/quests";
import type { BuyCheck, ShopItem } from "@/lib/game/shop";
import { requireUser } from "@/server/session";
import { getShopView } from "@/server/shop";
import { BuyButton } from "./buy-button";

export const metadata: Metadata = { title: "Shop" };

/** Why an item can't be bought right now, or null when it can. */
function disabledReason(check: BuyCheck): string | null {
  if (check.ok) return null;
  switch (check.reason) {
    case "max_freezes":
      return "You're holding the most you can";
    case "hearts_full":
      return "Your hearts are full";
    case "boost_running":
      return "Your boost is already running";
    case "not_enough_gems":
      return `You need ${check.missing} more gems`;
  }
}

const DESCRIPTION: Record<ShopItem, string> = {
  streak_freeze: "Covers one missed day. You can hold 2.",
  heart_refill: "Fill your hearts to 5 now.",
  xp_boost: `Every XP you earn counts twice for ${BOOST.minutes} minutes: lessons, practice and speed rounds.`,
};

export default async function ShopPage() {
  const user = await requireUser();
  const view = await getShopView(user);
  return (
    <div className="space-y-6">
      <header>
        <h1 className="font-display text-4xl">Shop</h1>
        <p className="mt-1 inline-flex items-center gap-1.5 text-lg font-bold text-lagoon-fg">
          <GemIcon size={22} className="text-lagoon-bright" />
          You have {view.gems.toLocaleString()} gems
        </p>
      </header>

      {view.items.map((item) => (
        <Card key={item.id}>
          <div className="flex items-start gap-3">
            {item.id === "streak_freeze" ? (
              <FreezeIcon size={36} className="shrink-0 text-lagoon-bright" />
            ) : item.id === "xp_boost" ? (
              <BoltIcon size={36} className="shrink-0 text-mango" />
            ) : (
              <HeartIcon size={36} className="shrink-0 text-gumamela-fg" />
            )}
            <div>
              <h2 className="font-display text-2xl">{item.name}</h2>
              <p className="text-ink-soft">{DESCRIPTION[item.id]}</p>
              {item.id === "xp_boost" && (
                <p className="mt-1 text-sm text-ink-soft">
                  Claim all three daily quests and you get {BOOST.questMinutes} minutes free.
                </p>
              )}
              {item.id === "xp_boost" && view.xpBoostUntil && (
                <p className="mt-2">
                  <BoostChip until={view.xpBoostUntil} link={false} />
                </p>
              )}
              {item.id === "streak_freeze" && (
                <>
                  <p className="mt-1 font-bold">
                    You have {view.streakFreezes} of {view.maxStreakFreezes}
                  </p>
                  <p className="mt-1 text-sm text-ink-soft">
                    Miss more days in a row than you have freezes, and the streak ends. You keep your freezes.
                  </p>
                </>
              )}
            </div>
          </div>
          <BuyButton
            item={item.id}
            requestId={crypto.randomUUID()}
            label={`Buy for ${item.price} gems`}
            disabledReason={disabledReason(item.check)}
          />
        </Card>
      ))}

      <Card>
        <h2 className="font-display text-2xl">How to earn gems</h2>
        <ul className="mt-2 list-disc space-y-1 pl-5">
          <li>Finish a lesson: {GEM_RULES.lesson} gems.</li>
          <li>Finish it without a mistake: {GEM_RULES.perfect} more.</li>
          <li>Lessons pay up to {GEM_RULES.lessonDailyCap} gems a day.</li>
          <li>
            Claim daily quests: {QUEST_GEMS.easy}, {QUEST_GEMS.medium} or {QUEST_GEMS.hard} gems.
          </li>
          <li>Streak milestones: {STREAK_MILESTONES.map((m) => `${m.days} days for ${m.gems}`).join(", ")}.</li>
        </ul>
      </Card>

      <Card>
        <h2 className="font-display text-2xl">Recent gems</h2>
        {view.history.length === 0 ? (
          <p className="mt-2 text-ink-soft">Nothing yet. Finish a lesson to earn your first gems.</p>
        ) : (
          <ul className="mt-2 space-y-1">
            {view.history.map((row) => (
              <li key={row.id} className="flex justify-between gap-3 rounded-xl px-3 py-1.5 odd:bg-seaglass">
                <span>
                  {GEM_REASON_LABEL[row.reason]} <span className="text-sm text-ink-soft">{row.day}</span>
                </span>
                <span className="font-bold text-lagoon-fg">
                  {row.amount > 0 ? "+" : "−"}
                  {Math.abs(row.amount)}
                </span>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}
