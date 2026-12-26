/**
 * Test-only helpers for the gem ledger (integration tests; never imported by app code).
 *
 * `grantGems` seeds a balance the way a credit would, and `expectLedgerConsistent` is the invariant
 * check every rewards test ends with: the cached `User.gems` equals the ledger sum, and each row's
 * `balanceAfter` equals the running sum in write order.
 */
import { randomUUID } from "node:crypto";
import { expect } from "vitest";
import { db } from "@/lib/db";

/** Asserts `User.gems === SUM(amount)` and that every row's `balanceAfter` is the running sum. */
export async function expectLedgerConsistent(userId: string): Promise<void> {
  const user = await db.user.findUniqueOrThrow({ where: { id: userId }, select: { gems: true } });
  const rows = await db.gemTransaction.findMany({
    where: { userId },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    select: { amount: true, balanceAfter: true },
  });
  let running = 0;
  for (const row of rows) {
    running += row.amount;
    expect(row.balanceAfter).toBe(running);
  }
  expect(user.gems).toBe(running);
}

/** Credits `amount` gems through one QUEST ledger row (unique key) and the matching balance. */
export async function grantGems(userId: string, amount: number, day = "2000-01-01"): Promise<void> {
  await db.$transaction(async (tx) => {
    // Same stamping rule as the app writer: strictly after the learner's latest row, on the app clock.
    const last = await tx.gemTransaction.findFirst({
      where: { userId },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      select: { createdAt: true },
    });
    const createdAt = new Date(last ? Math.max(Date.now(), last.createdAt.getTime() + 1) : Date.now());
    const user = await tx.user.update({ where: { id: userId }, data: { gems: { increment: amount } } });
    await tx.gemTransaction.create({
      data: {
        userId,
        amount,
        reason: "QUEST",
        sourceKey: `quest:test:${randomUUID()}`,
        day,
        balanceAfter: user.gems,
        createdAt,
      },
    });
  });
}
