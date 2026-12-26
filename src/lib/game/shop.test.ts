import { describe, expect, it } from "vitest";
import { MAX_HEARTS } from "./hearts";
import { MAX_STREAK_FREEZES, SHOP_ITEMS, SHOP_ITEM_IDS, canBuy, freezeCount } from "./shop";

describe("shop", () => {
  it("pins the prices and the freeze cap", () => {
    expect(SHOP_ITEMS).toEqual({
      streak_freeze: { price: 75, name: "Streak freeze", reason: "STREAK_FREEZE" },
      heart_refill: { price: 30, name: "Heart refill", reason: "HEART_REFILL" },
    });
    expect(SHOP_ITEM_IDS).toEqual(["streak_freeze", "heart_refill"]);
    expect(MAX_STREAK_FREEZES).toBe(2);
  });

  it("refuses a third freeze", () => {
    expect(canBuy("streak_freeze", { gems: 500, streakFreezes: MAX_STREAK_FREEZES, hearts: MAX_HEARTS })).toEqual({
      ok: false,
      reason: "max_freezes",
    });
  });

  it("refuses a refill at full hearts", () => {
    expect(canBuy("heart_refill", { gems: 500, streakFreezes: 0, hearts: MAX_HEARTS })).toEqual({
      ok: false,
      reason: "hearts_full",
    });
  });

  it("reports how many gems are missing", () => {
    expect(canBuy("streak_freeze", { gems: 44, streakFreezes: 0, hearts: MAX_HEARTS })).toEqual({
      ok: false,
      reason: "not_enough_gems",
      missing: SHOP_ITEMS.streak_freeze.price - 44,
    });
  });

  it("availability is checked before price", () => {
    expect(canBuy("streak_freeze", { gems: 0, streakFreezes: MAX_STREAK_FREEZES, hearts: MAX_HEARTS })).toEqual({
      ok: false,
      reason: "max_freezes",
    });
  });

  it("allows an affordable purchase", () => {
    expect(
      canBuy("streak_freeze", {
        gems: SHOP_ITEMS.streak_freeze.price,
        streakFreezes: MAX_STREAK_FREEZES - 1,
        hearts: MAX_HEARTS,
      }),
    ).toEqual({ ok: true });
    expect(
      canBuy("heart_refill", { gems: SHOP_ITEMS.heart_refill.price, streakFreezes: 0, hearts: MAX_HEARTS - 1 }),
    ).toEqual({ ok: true });
  });
});

describe("freezeCount", () => {
  it("pluralises", () => {
    expect(freezeCount(0)).toBe("0 streak freezes");
    expect(freezeCount(1)).toBe("1 streak freeze");
    expect(freezeCount(2)).toBe("2 streak freezes");
  });
});
