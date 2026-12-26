/**
 * Lazy streak-freeze settlement (spec §3). There is no cron: `getCurrentUser` calls
 * `settleStreakFreezes` on every request, and the write paths call `settleStreakInTx` under the
 * learner lock before doing anything else. The rule itself is the pure `settleStreak`.
 */
import "server-only";
import { db } from "@/lib/db";
import type { Prisma, User } from "@/generated/prisma/client";
import { dayKey, settleStreak } from "@/lib/game/streak";
import { lockLearner } from "./lock";

/**
 * Run the settlement rule for `user` and persist the result. The caller holds `lockLearner` and
 * passes a user read after taking it. Returns the updated user, or the same object when nothing changed.
 */
export async function settleStreakInTx(tx: Prisma.TransactionClient, user: User, now: Date): Promise<User> {
  const settlement = settleStreak(user, dayKey(now, user.timezone));
  switch (settlement.kind) {
    case "none":
      return user;
    case "bridged": {
      // skipDuplicates: a frozen day already recorded must not raise and abort the transaction.
      await tx.streakFreezeUse.createMany({
        data: settlement.frozenDays.map((day) => ({ userId: user.id, day })),
        skipDuplicates: true,
      });
      return tx.user.update({
        where: { id: user.id },
        data: { streakFreezes: settlement.state.streakFreezes, lastStreakDay: settlement.state.lastStreakDay },
      });
    }
    case "broken":
      return tx.user.update({ where: { id: user.id }, data: { streakBrokenOn: settlement.state.streakBrokenOn } });
  }
}

/**
 * Settle on a request. The pure rule runs first, so a learner with nothing to settle costs no query.
 * Otherwise take the lock and re-read the user (another request may have settled or spent freezes
 * already) before settling. Returns null when the user no longer exists.
 */
export async function settleStreakFreezes(user: User, now: Date = new Date()): Promise<User | null> {
  if (settleStreak(user, dayKey(now, user.timezone)).kind === "none") return user;
  return db.$transaction(async (tx) => {
    await lockLearner(tx, user.id);
    const current = await tx.user.findUnique({ where: { id: user.id } });
    return current ? settleStreakInTx(tx, current, now) : null;
  });
}

/**
 * `settleStreakFreezes` for read paths: settlement there is an optimisation, because every write path
 * settles again under the lock. A failure (lock wait, timeout, deadlock) is logged and the unsettled
 * user returned, so pages keep working instead of erroring.
 */
export async function settleStreakFreezesOrKeep(user: User, now: Date = new Date()): Promise<User | null> {
  try {
    return await settleStreakFreezes(user, now);
  } catch (error) {
    console.error(`streak settlement failed for user ${user.id}`, error);
    return user;
  }
}
