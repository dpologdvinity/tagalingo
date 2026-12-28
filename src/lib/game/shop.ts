/**
 * Shop rules: what an item costs and whether a learner may buy it right now. Pure; the server
 * (`src/server/shop.ts`) re-checks `canBuy` under the learner lock before debiting gems, so the
 * gem balance can never go negative and purchases can't exceed the caps below.
 */
import type { GemReason } from "./gems";
import { BOOST } from "./boost";
import { MAX_HEARTS } from "./hearts";

/** Things a learner can buy. */
export type ShopItem = "streak_freeze" | "heart_refill" | "xp_boost";

/** Every shop item, in display order. */
export const SHOP_ITEM_IDS: readonly ShopItem[] = ["streak_freeze", "heart_refill", "xp_boost"];

/** Most streak freezes a learner can hold at once. */
export const MAX_STREAK_FREEZES = 2;

/** Price, learner-facing name and the ledger reason of each item. */
export const SHOP_ITEMS: Record<
  ShopItem,
  { price: number; name: string; reason: Extract<GemReason, "STREAK_FREEZE" | "HEART_REFILL" | "XP_BOOST"> }
> = {
  streak_freeze: { price: 75, name: "Streak freeze", reason: "STREAK_FREEZE" },
  heart_refill: { price: 30, name: "Heart refill", reason: "HEART_REFILL" },
  xp_boost: { price: BOOST.price, name: "Double XP", reason: "XP_BOOST" },
};

/** The learner state a purchase depends on; `boostActive` (a Double XP window is running) defaults to false. */
export type BuyState = { gems: number; streakFreezes: number; hearts: number; boostActive?: boolean };

/** Outcome of `canBuy`: ok, unavailable (cap reached), or short of gems by `missing`. */
export type BuyCheck =
  | { ok: true }
  | { ok: false; reason: "max_freezes" | "hearts_full" | "boost_running" }
  | { ok: false; reason: "not_enough_gems"; missing: number };

/** Whether `item` can be bought in `state`. Availability is checked before price. */
export function canBuy(item: ShopItem, state: BuyState): BuyCheck {
  if (item === "streak_freeze" && state.streakFreezes >= MAX_STREAK_FREEZES) {
    return { ok: false, reason: "max_freezes" };
  }
  if (item === "heart_refill" && state.hearts >= MAX_HEARTS) return { ok: false, reason: "hearts_full" };
  if (item === "xp_boost" && state.boostActive) return { ok: false, reason: "boost_running" };
  const price = SHOP_ITEMS[item].price;
  if (state.gems < price) return { ok: false, reason: "not_enough_gems", missing: price - state.gems };
  return { ok: true };
}

/** "1 streak freeze" / "2 streak freezes", for headers and notices. */
export const freezeCount = (n: number): string => `${n} streak freeze${n === 1 ? "" : "s"}`;
