/**
 * The shop on the server: what a learner can buy right now, and purchases. A purchase runs under the
 * learner lock after streak settlement, re-checks `canBuy` against the settled state, writes the
 * negative ledger row and applies the grant in one transaction, so the balance can't go negative,
 * the freeze cap can't be exceeded by parallel requests, and a retried request id buys only once.
 */
import "server-only";
import { db } from "@/lib/db";
import { heartRefillMs } from "@/lib/env";
import type { User } from "@/generated/prisma/client";
import { purchaseKey } from "@/lib/game/gems";
import { liveHearts, MAX_HEARTS } from "@/lib/game/hearts";
import { canBuy, MAX_STREAK_FREEZES, SHOP_ITEM_IDS, SHOP_ITEMS, type BuyCheck, type ShopItem } from "@/lib/game/shop";
import { dayKey } from "@/lib/game/streak";
import { debitGems, getGemHistory } from "./gems";
import { lockLearner } from "./lock";
import { RewardsError } from "./rewards-error";
import { settleStreakInTx } from "./streak";

/** Everything the shop page shows. */
export type ShopView = {
  gems: number;
  streakFreezes: number;
  maxStreakFreezes: number;
  hearts: number;
  maxHearts: number;
  items: { id: ShopItem; name: string; price: number; check: BuyCheck }[];
  history: Awaited<ReturnType<typeof getGemHistory>>;
};

/** The shop for `user`, with hearts resolved to their value at `now`. */
export async function getShopView(user: User, now: Date = new Date()): Promise<ShopView> {
  const hearts = liveHearts(user, now, heartRefillMs()).hearts;
  const state = { gems: user.gems, streakFreezes: user.streakFreezes, hearts };
  return {
    gems: user.gems,
    streakFreezes: user.streakFreezes,
    maxStreakFreezes: MAX_STREAK_FREEZES,
    hearts,
    maxHearts: MAX_HEARTS,
    items: SHOP_ITEM_IDS.map((id) => ({
      id,
      name: SHOP_ITEMS[id].name,
      price: SHOP_ITEMS[id].price,
      check: canBuy(id, state),
    })),
    history: await getGemHistory(user.id),
  };
}

/** Learner-facing copy for a refused purchase. */
function refusal(check: Exclude<BuyCheck, { ok: true }>): RewardsError {
  switch (check.reason) {
    case "max_freezes":
      return new RewardsError("max_freezes", "You're holding the most you can.");
    case "hearts_full":
      return new RewardsError("hearts_full", "Your hearts are full.");
    case "not_enough_gems":
      return new RewardsError("not_enough_gems", `You need ${check.missing} more gems.`);
  }
}

/**
 * Buy `item`. `requestId` is the idempotency key (one per button render): a repeat of an already
 * completed purchase changes nothing and reports `alreadyDone`.
 */
export async function buyShopItem(
  userId: string,
  item: ShopItem,
  requestId: string,
  now: Date = new Date(),
): Promise<{ gems: number; streakFreezes: number; hearts: number; alreadyDone: boolean }> {
  return db.$transaction(async (tx) => {
    await lockLearner(tx, userId);
    const found = await tx.user.findUnique({ where: { id: userId } });
    if (!found) throw new RewardsError("invalid", "Your session has ended. Log in again.");
    const user = await settleStreakInTx(tx, found, now);
    const live = liveHearts(user, now, heartRefillMs());

    const done = await tx.gemTransaction.findFirst({
      where: { userId, sourceKey: purchaseKey(requestId) },
      select: { reason: true },
    });
    // A requestId belongs to one purchase: reusing it for another item is a client bug, not a repeat.
    if (done && done.reason !== SHOP_ITEMS[item].reason) {
      throw new RewardsError("invalid", "That purchase request was already used for a different item.");
    }
    if (done) return { gems: user.gems, streakFreezes: user.streakFreezes, hearts: live.hearts, alreadyDone: true };

    const check = canBuy(item, { gems: user.gems, streakFreezes: user.streakFreezes, hearts: live.hearts });
    if (!check.ok) throw refusal(check);

    const { price, reason } = SHOP_ITEMS[item];
    const gems = await debitGems(tx, user, dayKey(now, user.timezone), {
      reason,
      sourceKey: purchaseKey(requestId),
      price,
    });
    const granted = await tx.user.update({
      where: { id: userId },
      data:
        item === "streak_freeze" ? { streakFreezes: { increment: 1 } } : { hearts: MAX_HEARTS, heartsUpdatedAt: now },
    });
    return {
      gems,
      streakFreezes: granted.streakFreezes,
      hearts: liveHearts(granted, now, heartRefillMs()).hearts,
      alreadyDone: false,
    };
  });
}
