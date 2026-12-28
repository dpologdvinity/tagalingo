/**
 * Integration tests for shop purchases: the debit and the grant move together, caps and prices are
 * enforced under concurrency, a repeated request id buys once, and buying a freeze never repairs a
 * streak that settlement already ended. Each test passes an explicit `now`.
 */
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { db } from "@/lib/db";
import type { User } from "@/generated/prisma/client";
import { MAX_HEARTS } from "@/lib/game/hearts";
import { MAX_STREAK_FREEZES, SHOP_ITEMS } from "@/lib/game/shop";
import { dayKey, visibleStreak } from "@/lib/game/streak";
import { expectLedgerConsistent, grantGems } from "@/test/ledger";
import { RewardsError } from "./rewards-error";
import { buyShopItem, getShopView } from "./shop";
import { settleStreakFreezes } from "./streak";

const NOW = new Date("2026-12-09T12:00:00Z"); // timezone UTC, so the local day is 2026-12-09
const FREEZE = SHOP_ITEMS.streak_freeze.price;
const REFILL = SHOP_ITEMS.heart_refill.price;
let user: User;
let n = 0;

beforeEach(async () => {
  user = await db.user.create({
    data: { email: `shop${Date.now()}-${n++}@test.local`, name: "Shopper", passwordHash: "x", timezone: "UTC" },
  });
});

afterAll(async () => {
  await db.$disconnect();
});

const fresh = () => db.user.findUniqueOrThrow({ where: { id: user.id } });
/** The error code of a refused purchase (fails the test if it was not a RewardsError). */
async function refusal(promise: Promise<unknown>): Promise<string> {
  const error = await promise.then(
    () => null,
    (e: unknown) => e,
  );
  expect(error).toBeInstanceOf(RewardsError);
  return (error as RewardsError).code;
}

describe("buyShopItem", () => {
  it("a freeze purchase debits and grants together", async () => {
    await grantGems(user.id, 100);
    const result = await buyShopItem(user.id, "streak_freeze", randomUUID(), NOW);
    expect(result).toMatchObject({ gems: 100 - FREEZE, streakFreezes: 1, alreadyDone: false });
    expect(await fresh()).toMatchObject({ gems: 100 - FREEZE, streakFreezes: 1 });
    const row = await db.gemTransaction.findFirstOrThrow({ where: { userId: user.id, reason: "STREAK_FREEZE" } });
    expect(row).toMatchObject({ amount: -FREEZE, day: "2026-12-09", balanceAfter: 100 - FREEZE });
    await expectLedgerConsistent(user.id);
  });

  it("a refill fills hearts and restarts the refill clock", async () => {
    const long = new Date(NOW.getTime() - 1000);
    await db.user.update({ where: { id: user.id }, data: { hearts: 1, heartsUpdatedAt: long } });
    await grantGems(user.id, 50);
    const result = await buyShopItem(user.id, "heart_refill", randomUUID(), NOW);
    expect(result).toMatchObject({ gems: 50 - REFILL, hearts: MAX_HEARTS, alreadyDone: false });
    const after = await fresh();
    expect(after).toMatchObject({ hearts: MAX_HEARTS, gems: 50 - REFILL });
    expect(after.heartsUpdatedAt).toEqual(NOW);
    await expectLedgerConsistent(user.id);
  });

  it("a refill at full hearts is refused", async () => {
    await grantGems(user.id, 50);
    expect(await refusal(buyShopItem(user.id, "heart_refill", randomUUID(), NOW))).toBe("hearts_full");
    expect((await fresh()).gems).toBe(50);
    await expectLedgerConsistent(user.id);
  });

  it("a refill is refused for a short balance, naming how many gems are missing", async () => {
    await db.user.update({ where: { id: user.id }, data: { hearts: 0, heartsUpdatedAt: NOW } });
    await grantGems(user.id, REFILL - 4);
    const error = await buyShopItem(user.id, "heart_refill", randomUUID(), NOW).catch((e: unknown) => e);
    expect(error).toMatchObject({ code: "not_enough_gems", message: "You need 4 more gems." });
    await expectLedgerConsistent(user.id);
  });

  it("a third freeze is refused", async () => {
    await db.user.update({ where: { id: user.id }, data: { streakFreezes: MAX_STREAK_FREEZES } });
    await grantGems(user.id, 500);
    expect(await refusal(buyShopItem(user.id, "streak_freeze", randomUUID(), NOW))).toBe("max_freezes");
    expect(await fresh()).toMatchObject({ gems: 500, streakFreezes: MAX_STREAK_FREEZES });
    await expectLedgerConsistent(user.id);
  });

  it("the same requestId buys once", async () => {
    await grantGems(user.id, 200);
    const requestId = randomUUID();
    const first = await buyShopItem(user.id, "streak_freeze", requestId, NOW);
    const again = await buyShopItem(user.id, "streak_freeze", requestId, NOW);
    expect(first.alreadyDone).toBe(false);
    expect(again).toMatchObject({ alreadyDone: true, gems: 200 - FREEZE, streakFreezes: 1 });
    expect(await fresh()).toMatchObject({ gems: 200 - FREEZE, streakFreezes: 1 });
    await expectLedgerConsistent(user.id);
  });

  it("a reused requestId for a different item is refused, not reported as done", async () => {
    await grantGems(user.id, 200);
    await db.user.update({ where: { id: user.id }, data: { hearts: 2 } });
    const requestId = randomUUID();
    await buyShopItem(user.id, "streak_freeze", requestId, NOW);
    expect(await refusal(buyShopItem(user.id, "heart_refill", requestId, NOW))).toBe("invalid");
    expect(await fresh()).toMatchObject({ gems: 200 - FREEZE, hearts: 2 });
    await expectLedgerConsistent(user.id);
  });

  it("the same requestId racing in parallel buys once", async () => {
    await grantGems(user.id, 200);
    const requestId = randomUUID();
    const results = await Promise.all([
      buyShopItem(user.id, "streak_freeze", requestId, NOW),
      buyShopItem(user.id, "streak_freeze", requestId, NOW),
    ]);
    expect(results.map((r) => r.alreadyDone).sort()).toEqual([false, true]);
    expect(await fresh()).toMatchObject({ gems: 200 - FREEZE, streakFreezes: 1 });
    await expectLedgerConsistent(user.id);
  });

  it("five parallel purchases with gems for one buy exactly one", async () => {
    await grantGems(user.id, 80);
    const results = await Promise.allSettled(
      Array.from({ length: 5 }, () => buyShopItem(user.id, "streak_freeze", randomUUID(), NOW)),
    );
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const codes = results.flatMap((r) => (r.status === "rejected" ? [(r.reason as RewardsError).code] : []));
    expect(codes).toEqual(Array(4).fill("not_enough_gems"));
    expect(await fresh()).toMatchObject({ gems: 80 - FREEZE, streakFreezes: 1 });
    await expectLedgerConsistent(user.id);
  });

  it("parallel freeze purchases never exceed the cap", async () => {
    await db.user.update({ where: { id: user.id }, data: { streakFreezes: 1 } });
    await grantGems(user.id, 1000);
    const results = await Promise.allSettled(
      Array.from({ length: 3 }, () => buyShopItem(user.id, "streak_freeze", randomUUID(), NOW)),
    );
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(results.flatMap((r) => (r.status === "rejected" ? [(r.reason as RewardsError).code] : []))).toEqual([
      "max_freezes",
      "max_freezes",
    ]);
    expect(await fresh()).toMatchObject({ gems: 1000 - FREEZE, streakFreezes: MAX_STREAK_FREEZES });
    await expectLedgerConsistent(user.id);
  });

  it("buying a freeze after a miss does not repair the streak", async () => {
    // Spec §3 example 4: last lesson on the 7th, nothing on the 8th, no freeze held. Today is the 9th.
    await db.user.update({
      where: { id: user.id },
      data: { currentStreak: 10, longestStreak: 10, lastStreakDay: "2026-12-07", streakFreezes: 0 },
    });
    await grantGems(user.id, 200);
    await settleStreakFreezes(await fresh(), NOW);
    expect((await fresh()).streakBrokenOn).toBe("2026-12-09");

    await buyShopItem(user.id, "streak_freeze", randomUUID(), NOW);
    const after = await fresh();
    expect(after).toMatchObject({ streakFreezes: 1, streakBrokenOn: "2026-12-09", lastStreakDay: "2026-12-07" });
    expect(visibleStreak(after, dayKey(NOW, after.timezone))).toBe(0);

    await settleStreakFreezes(after, NOW);
    expect(await db.streakFreezeUse.count({ where: { userId: user.id } })).toBe(0);
    expect((await fresh()).streakFreezes).toBe(1);
    await expectLedgerConsistent(user.id);
  });
});

describe("getShopView", () => {
  it("lists both items with their purchase checks and resolves hearts at `now`", async () => {
    await db.user.update({ where: { id: user.id }, data: { hearts: 2, heartsUpdatedAt: NOW, streakFreezes: 1 } });
    await grantGems(user.id, 40);
    const view = await getShopView(await fresh(), NOW);
    expect(view).toMatchObject({ gems: 40, streakFreezes: 1, maxStreakFreezes: MAX_STREAK_FREEZES, hearts: 2 });
    expect(view.maxHearts).toBe(MAX_HEARTS);
    expect(view.items.map((i) => i.id)).toEqual(["streak_freeze", "heart_refill", "xp_boost"]);
    expect(view.items[0]!.check).toEqual({ ok: false, reason: "not_enough_gems", missing: FREEZE - 40 });
    expect(view.items[1]!.check).toEqual({ ok: true });
    expect(view.history).toHaveLength(1);
  });
});
