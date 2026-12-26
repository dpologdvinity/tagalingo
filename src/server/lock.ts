/**
 * The shared per-learner row lock. Lessons, gems, quests, the shop and streak settlement all
 * serialise on the same `SELECT … FOR UPDATE` of the `User` row, so they never interleave.
 */
import "server-only";
import type { Prisma } from "@/generated/prisma/client";

/**
 * Serialise game-state writes for one learner: lock their User row for the rest of the
 * transaction. Without this, two concurrent wrong answers could both read 5 hearts and both
 * write 4, or two simultaneous completions could both claim the first-time bonus.
 */
export async function lockLearner(tx: Prisma.TransactionClient, userId: string): Promise<void> {
  await tx.$queryRaw`SELECT id FROM "User" WHERE id = ${userId} FOR UPDATE`;
}
