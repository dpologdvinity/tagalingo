/**
 * Integration tests for the gem ledger writer: balance and ledger move together, duplicate keys are
 * skipped without aborting the transaction, debits never go below zero, and row order is write order.
 */
import { beforeEach, describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import { SHOP_ITEMS } from "@/lib/game/shop";
import { GEM_RULES, lessonKey, perfectKey, questKey, type GemCredit } from "@/lib/game/gems";
import { expectLedgerConsistent, grantGems } from "@/test/ledger";
import { GemLedgerError, creditGems, debitGems, getGemHistory, lessonGemsToday, paidKeys } from "./gems";
import { lockLearner } from "./lock";

const DAY = "2026-12-01";
let userId: string;
let n = 0;

beforeEach(async () => {
  const user = await db.user.create({
    data: { email: `gems${Date.now()}-${n++}@test.local`, name: "Gem Learner", passwordHash: "x" },
  });
  userId = user.id;
});

const credit = (key: string, amount: number, reason: GemCredit["reason"] = "QUEST"): GemCredit => ({
  reason,
  sourceKey: key,
  amount,
  label: key,
});

/** Runs `fn` under the learner lock with a fresh read of the user, as every write path does. */
async function inLock<T>(fn: (tx: Parameters<Parameters<typeof db.$transaction>[0]>[0], gems: number) => Promise<T>) {
  return db.$transaction(async (tx) => {
    await lockLearner(tx, userId);
    const user = await tx.user.findUniqueOrThrow({ where: { id: userId } });
    return fn(tx, user.gems);
  });
}

describe("creditGems", () => {
  it("credits update the balance and the ledger together", async () => {
    const result = await inLock((tx, gems) =>
      creditGems(tx, { id: userId, gems }, DAY, [credit(questKey(DAY, "a"), 5), credit(questKey(DAY, "b"), 10)]),
    );
    expect(result.balance).toBe(15);
    expect(result.credited).toHaveLength(2);
    expect((await db.user.findUniqueOrThrow({ where: { id: userId } })).gems).toBe(15);
    await expectLedgerConsistent(userId);
  });

  it("a duplicate key is skipped without aborting the transaction", async () => {
    const key = questKey(DAY, "dup");
    const result = await db.$transaction(async (tx) => {
      await lockLearner(tx, userId);
      const first = await creditGems(tx, { id: userId, gems: 0 }, DAY, [credit(key, 5)]);
      const second = await creditGems(tx, { id: userId, gems: first.balance }, DAY, [credit(key, 5)]);
      // A raw unique violation would have aborted the transaction; this later write must still work.
      const later = await creditGems(tx, { id: userId, gems: second.balance }, DAY, [credit(questKey(DAY, "x"), 3)]);
      return { first, second, later };
    });
    expect(result.second.credited).toEqual([]);
    expect(result.second.balance).toBe(5);
    expect(result.later.balance).toBe(8);
    expect(await db.gemTransaction.count({ where: { userId } })).toBe(2);
    await expectLedgerConsistent(userId);
  });

  it("three credits in one transaction keep their order and balanceAfter run", async () => {
    await inLock((tx, gems) =>
      creditGems(tx, { id: userId, gems }, DAY, [
        credit(questKey(DAY, "1"), 5),
        credit(questKey(DAY, "2"), 10),
        credit(questKey(DAY, "3"), 15),
      ]),
    );
    await grantGems(userId, 7);
    const rows = await db.gemTransaction.findMany({
      where: { userId },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      select: { amount: true, balanceAfter: true },
    });
    expect(rows.map((r) => r.amount)).toEqual([5, 10, 15, 7]);
    expect(rows.map((r) => r.balanceAfter)).toEqual([5, 15, 30, 37]);
    await expectLedgerConsistent(userId);
  });

  it("writes nothing and leaves the balance alone when given no credits", async () => {
    const result = await inLock((tx, gems) => creditGems(tx, { id: userId, gems }, DAY, []));
    expect(result).toEqual({ credited: [], balance: 0 });
  });
});

describe("debitGems", () => {
  it("debits the price and writes a negative row", async () => {
    await grantGems(userId, 100);
    const balance = await inLock((tx, gems) =>
      debitGems(tx, { id: userId, gems }, DAY, {
        reason: "STREAK_FREEZE",
        sourceKey: "purchase:r1",
        price: SHOP_ITEMS.streak_freeze.price,
      }),
    );
    expect(balance).toBe(100 - SHOP_ITEMS.streak_freeze.price);
    await expectLedgerConsistent(userId);
  });

  it("debit refuses to go below zero", async () => {
    await grantGems(userId, SHOP_ITEMS.streak_freeze.price - 1);
    await expect(
      inLock((tx, gems) =>
        debitGems(tx, { id: userId, gems }, DAY, {
          reason: "STREAK_FREEZE",
          sourceKey: "purchase:r2",
          price: SHOP_ITEMS.streak_freeze.price,
        }),
      ),
    ).rejects.toThrow(/insufficient gems or stale balance/);
    expect(await db.gemTransaction.count({ where: { userId, sourceKey: "purchase:r2" } })).toBe(0);
    await expectLedgerConsistent(userId);
  });
});

describe("ledger reads", () => {
  it("lessonGemsToday sums only lesson and perfect rows for the day", async () => {
    await inLock((tx, gems) =>
      creditGems(tx, { id: userId, gems }, DAY, [
        credit(lessonKey("l1", DAY), GEM_RULES.lesson, "LESSON"),
        credit(perfectKey("l1", DAY), GEM_RULES.perfect, "PERFECT_LESSON"),
        credit(questKey(DAY, "q"), 10, "QUEST"),
      ]),
    );
    await inLock((tx, gems) =>
      creditGems(tx, { id: userId, gems }, "2026-12-02", [credit(lessonKey("l2", "2026-12-02"), 5, "LESSON")]),
    );
    const total = await db.$transaction((tx) => lessonGemsToday(tx, userId, DAY));
    expect(total).toBe(GEM_RULES.lesson + GEM_RULES.perfect);
    await expectLedgerConsistent(userId);
  });

  it("paidKeys returns only the keys already in the ledger", async () => {
    await inLock((tx, gems) => creditGems(tx, { id: userId, gems }, DAY, [credit("streak:7", 20, "STREAK_MILESTONE")]));
    const paid = await db.$transaction((tx) => paidKeys(tx, userId, ["streak:7", "streak:30"]));
    expect([...paid]).toEqual(["streak:7"]);
  });

  it("getGemHistory returns the newest rows first, limited", async () => {
    await inLock((tx, gems) =>
      creditGems(tx, { id: userId, gems }, DAY, [credit(questKey(DAY, "1"), 5), credit(questKey(DAY, "2"), 10)]),
    );
    const history = await getGemHistory(userId, 1);
    expect(history).toHaveLength(1);
    expect(history[0]).toMatchObject({ reason: "QUEST", amount: 10, day: DAY });
  });
});

describe("writer guards", () => {
  it("credit rejects a stale balance and leaves no row", async () => {
    await grantGems(userId, 200);
    await expect(
      inLock((tx) => creditGems(tx, { id: userId, gems: 100 }, DAY, [credit(questKey(DAY, "stale"), 5)])),
    ).rejects.toThrow(/gem balance changed under the lock/);
    expect(await db.gemTransaction.count({ where: { userId, sourceKey: questKey(DAY, "stale") } })).toBe(0);
    await expectLedgerConsistent(userId);
  });

  it("debit rejects a stale balance that would still cover the price", async () => {
    await grantGems(userId, 200);
    await expect(
      inLock((tx) =>
        debitGems(tx, { id: userId, gems: 100 }, DAY, {
          reason: "HEART_REFILL",
          sourceKey: "purchase:stale",
          price: 30,
        }),
      ),
    ).rejects.toThrow(GemLedgerError);
    expect(await db.gemTransaction.count({ where: { userId, sourceKey: "purchase:stale" } })).toBe(0);
    await expectLedgerConsistent(userId);
  });

  it("debit with a used key throws a typed error instead of a unique violation", async () => {
    await grantGems(userId, 200);
    const debit = { reason: "HEART_REFILL" as const, sourceKey: "purchase:twice", price: 30 };
    await inLock((tx, gems) => debitGems(tx, { id: userId, gems }, DAY, debit));
    await expect(inLock((tx, gems) => debitGems(tx, { id: userId, gems }, DAY, debit))).rejects.toMatchObject({
      code: "duplicate_key",
    });
    await expectLedgerConsistent(userId);
  });

  it.each([0, -5, 1.5, Number.NaN])("both writers reject the amount %s", async (amount) => {
    await grantGems(userId, 100);
    await expect(
      inLock((tx, gems) => creditGems(tx, { id: userId, gems }, DAY, [credit(questKey(DAY, "bad"), amount)])),
    ).rejects.toMatchObject({ code: "invalid_amount" });
    await expect(
      inLock((tx, gems) =>
        debitGems(tx, { id: userId, gems }, DAY, { reason: "HEART_REFILL", sourceKey: "purchase:bad", price: amount }),
      ),
    ).rejects.toMatchObject({ code: "invalid_amount" });
    await expectLedgerConsistent(userId);
  });
});
