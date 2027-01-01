/**
 * Double XP boosts on the server: granting a window and writing the doubled XP. A grant is one
 * `XpBoostGrant` row (unique per learner and `sourceKey`, so a retry or a second quest claim can't
 * grant twice) plus a move of `User.xpBoostUntil`; both happen in the caller's transaction, under
 * `lockLearner`. The bonus XP of a session is its own `XpEvent` ("boost"), so the ledger shows the
 * base and the doubling separately (rules in `lib/game/boost`).
 */
import type { Prisma, User } from "@/generated/prisma/client";
import { boostBonus, extendBoost } from "@/lib/game/boost";

/**
 * Grant `minutes` of boost once per `sourceKey`: returns the new end of the window, or null when this
 * key was already granted (nothing changes). A running window is extended, never shortened.
 */
export async function grantBoostInTx(
  tx: Prisma.TransactionClient,
  user: Pick<User, "id" | "xpBoostUntil">,
  now: Date,
  grant: { sourceKey: string; minutes: number },
): Promise<Date | null> {
  const { count } = await tx.xpBoostGrant.createMany({
    data: [{ userId: user.id, sourceKey: grant.sourceKey, minutes: grant.minutes, createdAt: now }],
    skipDuplicates: true,
  });
  if (count === 0) return null;
  const until = extendBoost(user.xpBoostUntil, now, grant.minutes);
  await tx.user.update({ where: { id: user.id }, data: { xpBoostUntil: until } });
  return until;
}

/**
 * Write the XP events of one session: `base`, plus the boost bonus when a window is open at `now`.
 * Returns the bonus so the caller adds `base + bonus` to `User.totalXp` and the day's activity.
 */
export async function recordXpEvents(
  tx: Prisma.TransactionClient,
  user: Pick<User, "id" | "xpBoostUntil">,
  now: Date,
  base: number,
  reason: "lesson" | "practice" | "legendary" | "challenge",
): Promise<{ bonus: number }> {
  const bonus = boostBonus(base, user.xpBoostUntil, now);
  const rows: Prisma.XpEventCreateManyInput[] = [{ userId: user.id, amount: base, reason, createdAt: now }];
  if (bonus > 0) rows.push({ userId: user.id, amount: bonus, reason: "boost", createdAt: now });
  if (base > 0) await tx.xpEvent.createMany({ data: rows });
  return { bonus };
}
