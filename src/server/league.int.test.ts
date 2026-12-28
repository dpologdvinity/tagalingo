/**
 * Integration tests for tiered leagues: cohort assignment fills to 30 then opens a new cohort (also
 * when first joins race), and settlement promotes, demotes and pays the podium exactly once.
 *
 * Each test works in its own far-future week, so the tests never share a (week, tier) cohort with each
 * other or with leftovers of other suites.
 */
import { afterAll, describe, expect, it, vi } from "vitest";
import { db } from "@/lib/db";
import type { PrismaClient } from "@/generated/prisma/client";
import { COHORT_SIZE, SETTLE_GRACE_MS, weekKey, weekKeyEnd, weekKeyStart } from "@/lib/game/league";
import { expectLedgerConsistent } from "@/test/ledger";
import {
  getLeagueView,
  getUnseenLeagueResult,
  joinLeagueIfEarned,
  markLeagueResultsSeen,
  settleCohort,
  settleDueLeagues,
} from "./league";

let weekNo = 0;
let userNo = 0;
/** A distinct Monday-start week per call, far from any real date. */
const freshWeek = (): string => weekKey(new Date(Date.UTC(2040, 0, 2 + 7 * ++weekNo)));
/** A distinct week long before today, so `getLeagueView` (which reads the real clock) finds it due. */
const freshPastWeek = (): string => weekKey(new Date(Date.UTC(2020, 0, 6 + 7 * ++weekNo)));
/** An instant a minute into the week, so XP is inside it. */
const inWeek = (week: string, minutes = 1): Date => new Date(weekKeyStart(week).getTime() + minutes * 60_000);
/** The first instant the week can be settled, plus a minute. */
const afterWeek = (week: string): Date => new Date(weekKeyEnd(week).getTime() + SETTLE_GRACE_MS + 60_000);

async function makeUser(tier = 0, name = "League Learner") {
  return db.user.create({
    data: { email: `league${Date.now()}-${userNo++}@test.local`, name, passwordHash: "x", leagueTier: tier },
  });
}

const earn = (userId: string, week: string, amount: number, minutes = 1) =>
  db.xpEvent.create({ data: { userId, amount, reason: "lesson", createdAt: inWeek(week, minutes) } });

/** A cohort of `xps.length` seated learners, each with one XP event; returns users in the order of `xps`. */
async function seatCohort(week: string, tier: number, xps: number[]) {
  const cohort = await db.leagueCohort.create({ data: { week, tier, size: xps.length } });
  const users = [];
  for (const [i, xp] of xps.entries()) {
    const user = await makeUser(tier, `Member ${i}`);
    await earn(user.id, week, xp, 1 + i);
    await db.leagueMembership.create({ data: { userId: user.id, week, tier, cohortId: cohort.id } });
    users.push(user);
  }
  return { cohort, users };
}

const cohortSizes = async (week: string, tier: number) =>
  (await db.leagueCohort.findMany({ where: { week, tier }, orderBy: { createdAt: "asc" } })).map((c) => c.size);

afterAll(() => db.$disconnect());

/** The Prisma client behind the lazy `db` proxy, which has no own properties to spy on. */
const realClient = (): PrismaClient => (globalThis as unknown as { prisma: PrismaClient }).prisma;

describe("joining", () => {
  it("seats a learner at their first XP of the week, once", async () => {
    const week = freshWeek();
    const user = await makeUser();
    expect(await joinLeagueIfEarned(user.id, inWeek(week, 5))).toBeNull(); // nothing earned yet

    await earn(user.id, week, 15);
    const cohortId = await joinLeagueIfEarned(user.id, inWeek(week, 5));
    expect(cohortId).not.toBeNull();
    expect(await joinLeagueIfEarned(user.id, inWeek(week, 6))).toBe(cohortId);
    expect(await cohortSizes(week, 0)).toEqual([1]);
    expect(await db.leagueMembership.count({ where: { userId: user.id } })).toBe(1);
  });

  it("does not count XP from another week", async () => {
    const week = freshWeek();
    const previous = freshWeek();
    const user = await makeUser();
    await earn(user.id, previous, 50);
    expect(await joinLeagueIfEarned(user.id, inWeek(week, 5))).toBeNull();
  });

  it("fills a cohort to 30 and then opens a new one", async () => {
    const week = freshWeek();
    for (let i = 0; i < COHORT_SIZE + 1; i++) {
      const user = await makeUser();
      await earn(user.id, week, 10);
      await joinLeagueIfEarned(user.id, inWeek(week, 5));
    }
    expect(await cohortSizes(week, 0)).toEqual([COHORT_SIZE, 1]);
  });

  it("keeps cohorts at 30 or fewer, and opens only the cohorts needed, when first joins race", async () => {
    const week = freshWeek();
    const total = COHORT_SIZE + 6;
    const users = await Promise.all(Array.from({ length: total }, () => makeUser()));
    await Promise.all(users.map((u) => earn(u.id, week, 10)));
    await Promise.all(users.map((u) => joinLeagueIfEarned(u.id, inWeek(week, 5))));

    expect((await cohortSizes(week, 0)).sort((a, b) => b - a)).toEqual([COHORT_SIZE, 6]);
    expect(await db.leagueMembership.count({ where: { week } })).toBe(total);
    const sizes = await db.leagueCohort.findMany({
      where: { week },
      include: { _count: { select: { members: true } } },
    });
    for (const c of sizes) expect(c._count.members).toBe(c.size);
  });

  it("seats a double-submitting learner once", async () => {
    const week = freshWeek();
    const user = await makeUser();
    await earn(user.id, week, 10);
    const ids = await Promise.all([1, 2, 3].map(() => joinLeagueIfEarned(user.id, inWeek(week, 5))));
    expect(new Set(ids).size).toBe(1);
    expect(await cohortSizes(week, 0)).toEqual([1]);
  });

  it("keeps tiers apart", async () => {
    const week = freshWeek();
    const bronze = await makeUser(0);
    const gold = await makeUser(2);
    for (const u of [bronze, gold]) await earn(u.id, week, 10);
    await joinLeagueIfEarned(bronze.id, inWeek(week, 5));
    await joinLeagueIfEarned(gold.id, inWeek(week, 5));
    expect(await cohortSizes(week, 0)).toEqual([1]);
    expect(await cohortSizes(week, 2)).toEqual([1]);
  });
});

describe("settlement", () => {
  it("promotes, keeps and demotes by rank, pays the podium and records results", async () => {
    const week = freshWeek();
    // 12 learners at Gold (2): promote 6, demote floor((12 - 6) / 2) = 3. Learner i earns (i + 1) * 10 XP.
    const { cohort, users } = await seatCohort(
      week,
      2,
      Array.from({ length: 12 }, (_, i) => (i + 1) * 10),
    );
    const now = afterWeek(week);
    await settleDueLeagues(users[0].id, now);

    const results = await db.leagueResult.findMany({ where: { cohortId: cohort.id }, orderBy: { rank: "asc" } });
    expect(results).toHaveLength(12);
    expect(results.map((r) => r.userId)).toEqual([...users].reverse().map((u) => u.id)); // most XP first
    expect(results.map((r) => r.outcome)).toEqual([
      ...Array(6).fill("promoted"),
      ...Array(3).fill("stayed"),
      ...Array(3).fill("demoted"),
    ]);
    expect(results.map((r) => r.gems)).toEqual([20, 15, 10, 0, 0, 0, 0, 0, 0, 0, 0, 0]);

    const tiers = await db.user.findMany({
      where: { id: { in: users.map((u) => u.id) } },
      select: { id: true, leagueTier: true },
    });
    const tierOf = new Map(tiers.map((t) => [t.id, t.leagueTier]));
    expect(results.map((r) => tierOf.get(r.userId))).toEqual([3, 3, 3, 3, 3, 3, 2, 2, 2, 1, 1, 1]);
    expect((await db.leagueCohort.findUniqueOrThrow({ where: { id: cohort.id } })).settledAt).not.toBeNull();

    for (const r of results.slice(0, 3)) {
      const ledger = await db.gemTransaction.findMany({ where: { userId: r.userId, reason: "LEAGUE" } });
      expect(ledger.map((l) => [l.sourceKey, l.amount])).toEqual([[`league:${week}:${r.rank}`, r.gems]]);
      await expectLedgerConsistent(r.userId);
    }
  });

  it("is a no-op the second time, including when called at once", async () => {
    const week = freshWeek();
    const { cohort, users } = await seatCohort(week, 0, [50, 40, 30, 20, 10, 5]);
    const now = afterWeek(week);
    const done = await Promise.all([
      settleCohort(cohort.id, now),
      settleCohort(cohort.id, now),
      settleCohort(cohort.id, now),
    ]);
    expect(done.filter(Boolean)).toHaveLength(1);
    expect(await settleCohort(cohort.id, now)).toBe(false);
    await settleDueLeagues(users[0].id, now);

    expect(await db.leagueResult.count({ where: { cohortId: cohort.id } })).toBe(6);
    const winner = await db.user.findUniqueOrThrow({ where: { id: users[0].id } });
    expect(winner.gems).toBeGreaterThanOrEqual(20);
    expect(await db.gemTransaction.count({ where: { userId: users[0].id, reason: "LEAGUE" } })).toBe(1);
    await expectLedgerConsistent(users[0].id);
  });

  it("breaks a tie by who reached the total first", async () => {
    const week = freshWeek();
    const { cohort, users } = await seatCohort(week, 0, [30, 30, 30, 30, 30, 90]);
    // seatCohort stamps member i at minute 1 + i, so the earlier-seated learner reached 30 first.
    await settleCohort(cohort.id, afterWeek(week));
    const results = await db.leagueResult.findMany({ where: { cohortId: cohort.id }, orderBy: { rank: "asc" } });
    expect(results.map((r) => r.userId)).toEqual(
      [users[5], users[0], users[1], users[2], users[3], users[4]].map((u) => u.id),
    );
  });

  it("waits for the grace period and for the week to end", async () => {
    const week = freshWeek();
    const { cohort, users } = await seatCohort(week, 0, [20, 10]);
    await settleDueLeagues(users[0].id, new Date(weekKeyEnd(week).getTime() + 1_000));
    expect((await db.leagueCohort.findUniqueOrThrow({ where: { id: cohort.id } })).settledAt).toBeNull();
    await settleDueLeagues(users[0].id, inWeek(week, 30));
    expect((await db.leagueCohort.findUniqueOrThrow({ where: { id: cohort.id } })).settledAt).toBeNull();
    await settleDueLeagues(users[0].id, afterWeek(week));
    expect((await db.leagueCohort.findUniqueOrThrow({ where: { id: cohort.id } })).settledAt).not.toBeNull();
  });

  it("never demotes below Bronze or promotes above Diamond, and pays nothing in a thin cohort", async () => {
    const lowWeek = freshWeek();
    const low = await seatCohort(
      lowWeek,
      0,
      Array.from({ length: 12 }, (_, i) => (i + 1) * 10),
    );
    const topWeek = freshWeek();
    const top = await seatCohort(
      topWeek,
      9,
      Array.from({ length: 12 }, (_, i) => (i + 1) * 10),
    );
    const thinWeek = freshWeek();
    const thin = await seatCohort(thinWeek, 0, [100, 50]);
    await Promise.all([lowWeek, topWeek, thinWeek].map((w) => settleDueLeagues(low.users[0].id, afterWeek(w))));
    await settleCohort(top.cohort.id, afterWeek(topWeek));
    await settleCohort(thin.cohort.id, afterWeek(thinWeek));

    const lowest = await db.user.findMany({ where: { id: { in: low.users.map((u) => u.id) } } });
    expect(Math.min(...lowest.map((u) => u.leagueTier))).toBe(0);
    const highest = await db.user.findMany({ where: { id: { in: top.users.map((u) => u.id) } } });
    expect(Math.max(...highest.map((u) => u.leagueTier))).toBe(9);
    expect(await db.leagueResult.count({ where: { cohortId: thin.cohort.id, gems: { gt: 0 } } })).toBe(0);
  });

  it("unlocks the winner's league achievements and the climber's tier", async () => {
    const week = freshWeek();
    const { users } = await seatCohort(week, 1, [100, 90, 80, 70, 60, 50]);
    await settleCohort(
      (await db.leagueMembership.findFirstOrThrow({ where: { userId: users[0].id } })).cohortId,
      afterWeek(week),
    );
    const unlocks = (await db.achievementUnlock.findMany({ where: { userId: users[0].id } })).map(
      (u) => `${u.achievementKey}:${u.tier}`,
    );
    expect(unlocks).toContain("league_champion:1");
    // Silver to Gold is tier index 2, the first climber rung.
    expect(unlocks).toContain("league_climber:1");
    await expectLedgerConsistent(users[0].id);
  });
});

describe("the next week", () => {
  it("joins only after the earlier cohort is settled, at the new tier", async () => {
    const week = freshWeek();
    const next = weekKey(new Date(weekKeyEnd(week).getTime() + 1_000));
    const { cohort, users } = await seatCohort(week, 0, [60, 50, 40, 30, 20, 10]);
    await earn(users[5].id, next, 10);
    // Not settled yet (inside the grace period): the lowest-ranked learner cannot take a seat.
    expect(await joinLeagueIfEarned(users[5].id, new Date(weekKeyEnd(week).getTime() + 1_000))).toBeNull();

    await settleDueLeagues(users[5].id, afterWeek(week));
    const winner = users[0];
    await earn(winner.id, next, 10);
    const cohortId = await joinLeagueIfEarned(winner.id, afterWeek(week));
    expect(cohortId).not.toBeNull();
    const joined = await db.leagueCohort.findUniqueOrThrow({ where: { id: cohortId! } });
    expect([joined.week, joined.tier]).toEqual([next, 1]); // promoted from Bronze to Silver
    expect(cohort.week).toBe(week);
  });
});

describe("result card", () => {
  it("shows the newest unseen result until it is dismissed", async () => {
    const week = freshWeek();
    const { users } = await seatCohort(week, 0, [60, 50, 40, 30, 20, 10]);
    await settleDueLeagues(users[0].id, afterWeek(week));

    const result = await getUnseenLeagueResult(users[0].id);
    expect(result).toMatchObject({
      week,
      outcome: "promoted",
      fromName: "Bronze",
      toName: "Silver",
      rank: 1,
      size: 6,
      gems: 20,
    });
    await markLeagueResultsSeen(users[0].id);
    expect(await getUnseenLeagueResult(users[0].id)).toBeNull();
  });
});

describe("the league view", () => {
  it("costs a seated learner no transaction and no lock", async () => {
    const user = await makeUser();
    await db.xpEvent.create({ data: { userId: user.id, amount: 10, reason: "lesson" } });
    await getLeagueView(user.id); // joins this week's cohort
    const spies = [
      vi.spyOn(realClient(), "$transaction"),
      vi.spyOn(realClient(), "$executeRaw"),
      vi.spyOn(realClient(), "$queryRaw"),
    ];
    try {
      const view = await getLeagueView(user.id);
      expect(view.joined).toBe(true);
      expect(view.rows.some((r) => r.isMe)).toBe(true);
      for (const spy of spies) expect(spy).not.toHaveBeenCalled();
    } finally {
      for (const spy of spies) spy.mockRestore();
    }
  });

  it("costs a learner with no XP no transaction and no lock either", async () => {
    const user = await makeUser();
    const spy = vi.spyOn(realClient(), "$transaction");
    try {
      expect((await getLeagueView(user.id)).joined).toBe(false);
      expect(spy).not.toHaveBeenCalled();
    } finally {
      spy.mockRestore();
    }
  });

  it("still renders when a settlement fails, and settles on the next request", async () => {
    const week = freshPastWeek();
    const { cohort, users } = await seatCohort(week, 0, [60, 50, 40, 30, 20, 10]);
    const failing = vi.spyOn(realClient(), "$transaction").mockRejectedValueOnce(new Error("lock timeout"));
    const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      const view = await getLeagueView(users[0].id);
      expect(view.joined).toBe(false);
      expect(logged).toHaveBeenCalled();
      expect((await db.leagueCohort.findUniqueOrThrow({ where: { id: cohort.id } })).settledAt).toBeNull();
    } finally {
      failing.mockRestore();
      logged.mockRestore();
    }
    await getLeagueView(users[0].id);
    expect((await db.leagueCohort.findUniqueOrThrow({ where: { id: cohort.id } })).settledAt).not.toBeNull();
  });

  it("does not count a first place that paid nothing as a league win", async () => {
    const week = freshPastWeek();
    const { cohort, users } = await seatCohort(week, 0, [100, 50]); // two learners: below REWARD_MIN_COHORT
    await settleCohort(cohort.id, afterWeek(week));
    expect((await db.leagueResult.findFirstOrThrow({ where: { userId: users[0].id } })).rank).toBe(1);
    const { loadAchievementStats } = await import("./achievement-stats");
    expect((await loadAchievementStats(db, users[0].id)).leagueWins).toBe(0);
  });
});
