/**
 * Tiered weekly leagues on the server: joining a cohort, lazy settlement and the read models behind
 * `/leaderboard`, the side panel and the result card. The rules themselves are pure and live in
 * `lib/game/league`.
 *
 * Fast path. Reading a league (the app layout does so on every full page load) takes no lock and no
 * transaction for a learner who is already seated or has no XP yet: one to two plain reads. Only a real join or
 * a real settlement locks anything.
 *
 * Joining. A learner with XP in the current week and no seat yet takes one in the newest open cohort of
 * their tier. Joins of one (week, tier) are serialised by a transaction-scoped advisory lock, so there is
 * only ever one open cohort per tier and week, it fills to `COHORT_SIZE`, and two simultaneous first joins
 * can never overfill it or open two half-empty cohorts. The lock order is always advisory lock, then the
 * learner row (`lockLearner`); a join starts from a hint of the tier read without locks and re-checks it
 * after locking, so a settlement that moved the tier in between makes it retry instead of joining wrongly.
 * Joining is its own transaction, after the lesson that earned the XP has committed: a failure never fails
 * the lesson, and the next page load joins (the week's standing counts every XP event, so nothing is lost).
 *
 * Settling. A cohort is settled by whichever of its members next makes a request after
 * `weekEnd + SETTLE_GRACE_MS` (the app layout calls `settleDueLeagues`), never by a clock. It runs in one
 * transaction that locks the cohort row `FOR UPDATE` and checks `settledAt`, so concurrent or repeated
 * settlement is a no-op: it ranks the members by the week's XP, writes one `LeagueResult` each, moves
 * `User.leagueTier`, pays the podium through the gem ledger (key `league:<week>:<rank>`) and syncs the
 * achievements a win or a promotion can unlock. Settlement takes no advisory lock and only ever touches
 * past weeks, while joins touch the current one and the grace period outlasts any in-flight join, so the
 * two cannot deadlock. A learner joins a new week only once all their earlier cohorts are settled, so
 * tiers change strictly in week order.
 */
import "server-only";
import { cache } from "react";
import { db } from "@/lib/db";
import type { Prisma } from "@/generated/prisma/client";
import { dayKey } from "@/lib/game/streak";
import type { GemCredit } from "@/lib/game/gems";
import {
  COHORT_SIZE,
  TOP_TIER,
  isSettleable,
  leagueSourceKey,
  nextWeekStartUtc,
  outcomeFor,
  rankMembers,
  rewardFor,
  tierName,
  weekKey,
  weekKeyEnd,
  weekKeyStart,
  zoneOf,
  zoneSizes,
  type LeagueOutcome,
  type MemberWeek,
} from "@/lib/game/league";
import { syncAchievementsInTx } from "./achievements";
import { creditGems } from "./gems";
import { lockLearner } from "./lock";

/** A cohort settles in one transaction of up to a few hundred statements; Prisma's default 5 s is too tight. */
const SETTLE_TX_OPTIONS = { timeout: 30_000, maxWait: 10_000 } as const;

/** Times a join starts over because the learner's tier changed under it. */
const JOIN_ATTEMPTS = 3;

/** Weekly XP per user for `userIds` in week `week`: total and the instant the latest XP arrived. */
export async function weeklyXp(
  client: Prisma.TransactionClient | typeof db,
  userIds: string[],
  week: string,
): Promise<Map<string, { xp: number; reachedAt: Date }>> {
  const rows = await client.xpEvent.groupBy({
    by: ["userId"],
    where: { userId: { in: userIds }, createdAt: { gte: weekKeyStart(week), lt: weekKeyEnd(week) } },
    _sum: { amount: true },
    _max: { createdAt: true },
  });
  return new Map(
    rows.map((r) => [r.userId, { xp: r._sum.amount ?? 0, reachedAt: r._max.createdAt ?? weekKeyStart(week) }]),
  );
}

/** A learner's seat this week: the cohort and the tier it is in. */
type Seat = { cohortId: string; tier: number };

/**
 * Seat the learner in this week's cohort if they have earned XP this week and have no seat yet, and return
 * the seat (null when there is nothing to join: no XP, or an earlier week still unsettled). Safe to call any
 * number of times, from any number of requests.
 *
 * Fast path, no locks and no transaction: a learner who already has a seat, or has no XP this week, costs
 * one or two plain reads. Only a real join takes the advisory lock and the learner lock.
 */
async function ensureSeat(userId: string, now: Date): Promise<Seat | null> {
  const week = weekKey(now);
  const seated = await db.leagueMembership.findUnique({
    where: { userId_week: { userId, week } },
    select: { cohortId: true, tier: true },
  });
  if (seated) return seated;
  const earned = await db.xpEvent.findFirst({
    where: { userId, createdAt: { gte: weekKeyStart(week), lt: weekKeyEnd(week) }, amount: { gt: 0 } },
    select: { id: true },
  });
  if (!earned) return null;
  return joinLocked(userId, week);
}

/** The locked join: everything is re-checked under the locks (see the module header for the lock order). */
async function joinLocked(userId: string, week: string): Promise<Seat | null> {
  for (let attempt = 0; attempt < JOIN_ATTEMPTS; attempt++) {
    const hint = await db.user.findUnique({ where: { id: userId }, select: { leagueTier: true } });
    if (!hint) return null;
    const outcome = await db.$transaction(async (tx) => {
      // Advisory lock first, learner row second: the one order every join uses.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`league:${week}:${hint.leagueTier}`}, 0))`;
      await lockLearner(tx, userId);
      const user = await tx.user.findUniqueOrThrow({ where: { id: userId }, select: { leagueTier: true } });
      if (user.leagueTier !== hint.leagueTier) return "retry" as const;

      const seat = await tx.leagueMembership.findUnique({ where: { userId_week: { userId, week } } });
      if (seat) return { cohortId: seat.cohortId, tier: seat.tier };
      const unsettled = await tx.leagueMembership.count({
        where: { userId, week: { lt: week }, cohort: { settledAt: null } },
      });
      if (unsettled > 0) return null;
      const xp = await tx.xpEvent.aggregate({
        where: { userId, createdAt: { gte: weekKeyStart(week), lt: weekKeyEnd(week) } },
        _sum: { amount: true },
      });
      if ((xp._sum.amount ?? 0) <= 0) return null;

      const open = await tx.leagueCohort.findFirst({
        where: { week, tier: user.leagueTier, size: { lt: COHORT_SIZE } },
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        select: { id: true },
      });
      const cohortId = open?.id ?? (await tx.leagueCohort.create({ data: { week, tier: user.leagueTier } })).id;
      await tx.leagueMembership.create({ data: { userId, week, tier: user.leagueTier, cohortId } });
      await tx.leagueCohort.update({ where: { id: cohortId }, data: { size: { increment: 1 } } });
      return { cohortId, tier: user.leagueTier };
    });
    if (outcome !== "retry") return outcome;
  }
  return null;
}

/** Seat the learner if they have earned XP this week; returns the cohort id or null (see `ensureSeat`). */
export async function joinLeagueIfEarned(userId: string, now: Date = new Date()): Promise<string | null> {
  return (await ensureSeat(userId, now))?.cohortId ?? null;
}

/**
 * Settle one cohort. Returns false when it was already settled (or is gone), true when this call did it.
 * The caller decides the week is over; see `settleDueLeagues`.
 */
export async function settleCohort(cohortId: string, now: Date = new Date()): Promise<boolean> {
  return db.$transaction(async (tx) => {
    const [cohort] = await tx.$queryRaw<{ id: string; week: string; tier: number; settledAt: Date | null }[]>`
      SELECT id, week, tier, "settledAt" FROM "LeagueCohort" WHERE id = ${cohortId} FOR UPDATE`;
    if (!cohort || cohort.settledAt) return false;

    const seats = await tx.leagueMembership.findMany({ where: { cohortId }, select: { userId: true } });
    const xp = await weeklyXp(
      tx,
      seats.map((s) => s.userId),
      cohort.week,
    );
    const members: MemberWeek[] = seats.map((s) => ({
      userId: s.userId,
      xp: xp.get(s.userId)?.xp ?? 0,
      reachedAt: xp.get(s.userId)?.reachedAt ?? weekKeyStart(cohort.week),
    }));
    const ranked = rankMembers(members).map((m) => ({
      ...m,
      ...outcomeFor({ tier: cohort.tier, rank: m.rank, size: members.length }),
      gems: rewardFor({ rank: m.rank, size: members.length, xp: m.xp }),
    }));

    // Move tiers: one UPDATE per destination tier (at most three).
    for (const toTier of new Set(ranked.map((m) => m.toTier))) {
      await tx.user.updateMany({
        where: { id: { in: ranked.filter((m) => m.toTier === toTier).map((m) => m.userId) } },
        data: { leagueTier: toTier },
      });
    }

    // Podium gems through the ledger, one learner at a time under their own lock, in id order.
    const paid = new Map<string, number>();
    for (const m of [...ranked].filter((r) => r.gems > 0).sort((a, b) => (a.userId < b.userId ? -1 : 1))) {
      await lockLearner(tx, m.userId);
      const user = await tx.user.findUniqueOrThrow({ where: { id: m.userId } });
      const credit: GemCredit = {
        reason: "LEAGUE",
        sourceKey: leagueSourceKey(cohort.week, m.rank),
        amount: m.gems,
        label: `${tierName(cohort.tier)} League, place ${m.rank}`,
      };
      const { credited } = await creditGems(tx, user, dayKey(now, user.timezone), [credit]);
      if (credited.length > 0) paid.set(m.userId, m.gems);
    }

    await tx.leagueResult.createMany({
      data: ranked.map((m) => ({
        userId: m.userId,
        week: cohort.week,
        cohortId,
        fromTier: cohort.tier,
        toTier: m.toTier,
        rank: m.rank,
        cohortSize: members.length,
        xp: m.xp,
        outcome: m.outcome,
        gems: paid.get(m.userId) ?? 0,
        settledAt: now,
      })),
      skipDuplicates: true,
    });

    // A win or a promotion can unlock a league achievement: record and pay it now, not at the next lesson.
    for (const m of ranked
      .filter((r) => r.rank === 1 || r.outcome === "promoted")
      .sort((a, b) => (a.userId < b.userId ? -1 : 1))) {
      await lockLearner(tx, m.userId);
      const user = await tx.user.findUniqueOrThrow({ where: { id: m.userId } });
      await syncAchievementsInTx(tx, user, now);
    }

    await tx.leagueCohort.update({ where: { id: cohortId }, data: { settledAt: now } });
    return true;
  }, SETTLE_TX_OPTIONS);
}

/**
 * Settle every finished week the learner has a seat in, oldest first. Called on each app request, so it
 * costs one indexed read when there is nothing to do.
 */
export async function settleDueLeagues(userId: string, now: Date = new Date()): Promise<void> {
  const open = await db.leagueMembership.findMany({
    where: { userId, week: { lt: weekKey(now) }, cohort: { settledAt: null } },
    select: { week: true, cohortId: true },
    orderBy: { week: "asc" },
  });
  for (const seat of open) if (isSettleable(seat.week, now)) await settleCohort(seat.cohortId, now);
}

export type LeagueRow = {
  rank: number;
  userId: string;
  name: string;
  xp: number;
  avatarHue: number;
  /** Set on the friends board, where a row links to that learner's profile. */
  username?: string | null;
  isMe: boolean;
  zone: "promote" | "stay" | "demote";
};

export type LeagueView = {
  tier: number;
  tierName: string;
  /** Whether the learner has a seat this week; false until they earn XP. */
  joined: boolean;
  resetsAt: string;
  rows: LeagueRow[];
  size: number;
  promote: number;
  demote: number;
  /** The learner's place, or null when not joined. */
  myRank: number | null;
};

/**
 * The learner's league this week, after settling anything due and joining if they have earned XP.
 * Cached per request, so the layout, side panel and page share one set of queries.
 */
export const getLeagueView = cache(async (userId: string): Promise<LeagueView> => {
  const now = new Date();
  // A settlement failure (lock wait, timeout) is logged and retried by the next request, never a 500.
  await settleDueLeagues(userId, now).catch((e) => console.error(`league settlement failed for user ${userId}`, e));
  const week = weekKey(now);
  const seat = await ensureSeat(userId, now).catch((e) => {
    console.error(`league join failed for user ${userId}`, e);
    return null;
  });
  const base = { resetsAt: nextWeekStartUtc(now).toISOString() };
  if (!seat) {
    const user = await db.user.findUniqueOrThrow({ where: { id: userId }, select: { leagueTier: true } });
    return {
      ...base,
      tier: user.leagueTier,
      tierName: tierName(user.leagueTier),
      joined: false,
      rows: [],
      size: 0,
      promote: 0,
      demote: 0,
      myRank: null,
    };
  }
  const people = await db.leagueMembership.findMany({
    where: { cohortId: seat.cohortId },
    select: { user: { select: { id: true, name: true, avatarHue: true } } },
  });
  const xp = await weeklyXp(
    db,
    people.map((p) => p.user.id),
    week,
  );
  const ranked = rankMembers(
    people.map((p) => ({
      userId: p.user.id,
      xp: xp.get(p.user.id)?.xp ?? 0,
      reachedAt: xp.get(p.user.id)?.reachedAt ?? weekKeyStart(week),
    })),
  );
  const byId = new Map(people.map((p) => [p.user.id, p.user]));
  const size = ranked.length;
  const rows = ranked.map((m): LeagueRow => {
    const u = byId.get(m.userId);
    return {
      rank: m.rank,
      userId: m.userId,
      name: u?.name ?? "Learner",
      xp: m.xp,
      avatarHue: u?.avatarHue ?? 180,
      isMe: m.userId === userId,
      zone: zoneOf({ tier: seat.tier, rank: m.rank, size }),
    };
  });
  const sizes = zoneSizes(size);
  return {
    ...base,
    tier: seat.tier,
    tierName: tierName(seat.tier),
    joined: true,
    rows,
    size,
    promote: seat.tier < TOP_TIER ? sizes.promote : 0,
    demote: seat.tier > 0 ? sizes.demote : 0,
    myRank: rows.find((r) => r.isMe)?.rank ?? null,
  };
});

/** A settled week's result, as the result card shows it. */
export type LeagueResultView = {
  week: string;
  outcome: LeagueOutcome;
  fromTier: number;
  toTier: number;
  fromName: string;
  toName: string;
  rank: number;
  size: number;
  gems: number;
};

/** The learner's newest result they have not dismissed, or null. */
export async function getUnseenLeagueResult(userId: string): Promise<LeagueResultView | null> {
  const r = await db.leagueResult.findFirst({ where: { userId, seenAt: null }, orderBy: { week: "desc" } });
  if (!r) return null;
  return {
    week: r.week,
    outcome: r.outcome,
    fromTier: r.fromTier,
    toTier: r.toTier,
    fromName: tierName(r.fromTier),
    toName: tierName(r.toTier),
    rank: r.rank,
    size: r.cohortSize,
    gems: r.gems,
  };
}

/** Dismiss every pending result card (an older week's card is not worth showing after a newer one). */
export async function markLeagueResultsSeen(userId: string, now: Date = new Date()): Promise<void> {
  await db.leagueResult.updateMany({ where: { userId, seenAt: null }, data: { seenAt: now } });
}
