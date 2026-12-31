/**
 * Account deletion. Deleting the `User` row cascades through everything the learner owns (attempts and their
 * answers, progress, XP and gem ledgers, streak freezes, achievements, boosts, speed rounds, league seats and
 * results, follows both ways, reports about them, card flags, cached explanations of their answers, reminder push
 * subscriptions, monthly badges, friend streaks and invites on either side, emailed reset and verification links).
 * Three relations are `SET NULL` instead because the row belongs to someone else or to the course:
 * a report the learner sent about another profile (kept for the owner, reporter erased), and the reviewer on
 * exercises and verb tables they approved.
 *
 * Two things have no foreign key and are cleaned here: the rate-limit counters keyed by their email or id, and
 * the open league cohort's seat count.
 */
import "server-only";
import { db } from "@/lib/db";
import { DEMO_ACCOUNT } from "@/lib/demo";
import { forgotEmailKey, loginEmailKey } from "@/lib/rate-limit";

/** Delete the learner and everything that names them, in one transaction. Idempotent. */
export async function deleteAccount(user: { id: string; email: string }): Promise<void> {
  // The demo account is shared, and a Studio reviewer: deleting it would end the demo and unattribute reviews.
  if (user.email === DEMO_ACCOUNT.email) throw new Error("The shared demo account can't be deleted.");
  await db.$transaction(async (tx) => {
    // A cohort still open for its week counts seats in `size`; free this learner's. Settled cohorts keep
    // their size, which other learners' stored results refer to.
    const seats = await tx.leagueMembership.findMany({
      where: { userId: user.id, cohort: { settledAt: null } },
      select: { cohortId: true },
    });
    // `settledAt: null` is checked again here: a settlement that commits between the two statements keeps its size.
    for (const { cohortId } of seats)
      await tx.leagueCohort.updateMany({
        where: { id: cohortId, settledAt: null, size: { gt: 0 } },
        data: { size: { decrement: 1 } },
      });

    // Keys end in the learner's id (`generate:user:<id>`, `challenge:start:<id>`, ...); log-in and forgot-password
    // counters use the email.
    await tx.rateLimitBucket.deleteMany({
      where: {
        OR: [
          { key: loginEmailKey(user.email) },
          { key: forgotEmailKey(user.email) },
          { key: { endsWith: `:${user.id}` } },
          // `testout:<id>:<unit>` and `placement:<id>` (assessment limiter) have the id in the middle or the end.
          { key: { startsWith: `testout:${user.id}:` } },
        ],
      },
    });
    await tx.user.deleteMany({ where: { id: user.id } });
  });
}
