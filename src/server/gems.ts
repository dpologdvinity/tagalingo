/**
 * The gem ledger writer. This module is the ONLY writer of `User.gems`: every change goes through
 * `creditGems` / `debitGems`, which append `GemTransaction` rows (never updated or deleted) and move
 * the cached balance in the same transaction.
 *
 * Callers must hold `lockLearner` for the transaction and pass a user read after taking it, so the
 * balance they pass in is the true one.
 *
 * Duplicate idempotency keys are skipped with `createMany({ skipDuplicates: true })` (ON CONFLICT DO
 * NOTHING). A raw unique violation would abort the whole Postgres transaction, so none is ever raised.
 *
 * `createdAt` is set explicitly, never left to the DB default: `now()` is constant within a
 * transaction, which would make `(createdAt, id)` order differ from write order. Each row gets a
 * strictly later stamp than the learner's previous row, so ledger order equals write order.
 */
import "server-only";
import { db } from "@/lib/db";
import type { Prisma, User } from "@/generated/prisma/client";
import type { GemCredit, GemReason } from "@/lib/game/gems";

type LedgerUser = Pick<User, "id" | "gems">;

/** First stamp to use for a new row: now, but strictly after the learner's latest row. */
async function nextStamp(tx: Prisma.TransactionClient, userId: string): Promise<Date> {
  const last = await tx.gemTransaction.findFirst({
    where: { userId },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    select: { createdAt: true },
  });
  const now = Date.now();
  return new Date(last ? Math.max(now, last.createdAt.getTime() + 1) : now);
}

/**
 * Append credits in order, skipping keys already in the ledger, then set the balance once.
 * Returns the credits that were actually written and the resulting balance.
 */
export async function creditGems(
  tx: Prisma.TransactionClient,
  user: LedgerUser,
  day: string,
  credits: readonly GemCredit[],
): Promise<{ credited: GemCredit[]; balance: number }> {
  const credited: GemCredit[] = [];
  let running = user.gems;
  if (credits.length === 0) return { credited, balance: running };

  const start = (await nextStamp(tx, user.id)).getTime();
  for (const [i, credit] of credits.entries()) {
    const { count } = await tx.gemTransaction.createMany({
      data: [
        {
          userId: user.id,
          amount: credit.amount,
          reason: credit.reason,
          sourceKey: credit.sourceKey,
          day,
          balanceAfter: running + credit.amount,
          createdAt: new Date(start + i),
        },
      ],
      skipDuplicates: true,
    });
    if (count === 0) continue;
    running += credit.amount;
    credited.push(credit);
  }
  if (credited.length > 0) await tx.user.update({ where: { id: user.id }, data: { gems: running } });
  return { credited, balance: running };
}

/**
 * Spend gems: append the negative row, then lower the balance only if it still covers the price.
 * Throws (rolling back the insert) when it doesn't; the lock already rules that out, so this is the
 * second line of defence after the lock and before the database CHECK.
 */
export async function debitGems(
  tx: Prisma.TransactionClient,
  user: LedgerUser,
  day: string,
  debit: { reason: Extract<GemReason, "STREAK_FREEZE" | "HEART_REFILL">; sourceKey: string; price: number },
): Promise<number> {
  await tx.gemTransaction.create({
    data: {
      userId: user.id,
      amount: -debit.price,
      reason: debit.reason,
      sourceKey: debit.sourceKey,
      day,
      balanceAfter: user.gems - debit.price,
      createdAt: await nextStamp(tx, user.id),
    },
  });
  const changed = await tx.$executeRaw`
    UPDATE "User" SET gems = gems - ${debit.price} WHERE id = ${user.id} AND gems >= ${debit.price}`;
  if (changed === 0) throw new Error("gem balance changed under the lock");
  return user.gems - debit.price;
}

/** Gems earned from lessons (LESSON and PERFECT_LESSON rows) on one local day, for the daily cap. */
export async function lessonGemsToday(tx: Prisma.TransactionClient, userId: string, day: string): Promise<number> {
  const sum = await tx.gemTransaction.aggregate({
    where: { userId, day, reason: { in: ["LESSON", "PERFECT_LESSON"] } },
    _sum: { amount: true },
  });
  return sum._sum.amount ?? 0;
}

/** Which of `keys` are already in the learner's ledger (for one-time milestone payouts). */
export async function paidKeys(tx: Prisma.TransactionClient, userId: string, keys: string[]): Promise<Set<string>> {
  if (keys.length === 0) return new Set();
  const rows = await tx.gemTransaction.findMany({
    where: { userId, sourceKey: { in: keys } },
    select: { sourceKey: true },
  });
  return new Set(rows.map((r) => r.sourceKey));
}

/** The learner's latest ledger rows, newest first, for the shop page. */
export async function getGemHistory(
  userId: string,
  limit = 10,
): Promise<{ reason: GemReason; amount: number; day: string; createdAt: Date }[]> {
  return db.gemTransaction.findMany({
    where: { userId },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: limit,
    select: { reason: true, amount: true, day: true, createdAt: true },
  });
}
