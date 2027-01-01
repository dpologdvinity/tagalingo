/**
 * Integration tests for the monthly challenge and the goal-day stamp it and friend streaks read: progress is
 * summed over the learner's own local month, a completed challenge pays once through the ledger with a
 * badge, and past badges stay. Every test passes an explicit `now`.
 */
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import type { User } from "@/generated/prisma/client";
import { MONTHLY_GEMS, monthlyChallenge } from "@/lib/game/monthly";
import { monthlyKey } from "@/lib/game/gems";
import { unlockAllAchievementsSilently } from "@/test/achievements";
import { expectLedgerConsistent } from "@/test/ledger";
import { recordDailyActivity, stampGoalIfReached } from "./activity";
import { syncAchievementsInTx } from "./achievements";
import { lockLearner } from "./lock";
import { getMonthlyBadges, getMonthlyChallenge, syncMonthlyChallengeInTx } from "./monthly";

const TZ = "Asia/Manila"; // UTC+8, no DST
/** 01:00 on 1 January 2027 in Manila, still 31 December in UTC. */
const NEW_YEAR = new Date("2026-12-31T17:00:00Z");
/** 20:00 on 20 January 2027 in Manila. */
const MID_JANUARY = new Date("2027-01-20T12:00:00Z");

let n = 0;
let user: User;

beforeEach(async () => {
  const id = `monthly-${Date.now()}-${n++}`;
  user = await db.user.create({
    data: { id, email: `${id}@test.local`, name: "Monthly Learner", passwordHash: "x", timezone: TZ, dailyGoalXp: 20 },
  });
  await unlockAllAchievementsSilently(user.id);
});

afterAll(async () => {
  await db.user.deleteMany({ where: { id: { startsWith: "monthly-" } } });
});

/** Run `syncMonthlyChallengeInTx` the way a reward path does: under the learner lock, with the balance read under it. */
const sync = (now: Date) =>
  db.$transaction(async (tx) => {
    await lockLearner(tx, user.id);
    const fresh = await tx.user.findUniqueOrThrow({ where: { id: user.id } });
    return syncMonthlyChallengeInTx(tx, fresh, now);
  });

/** One activity row per day, `xp` each. */
const seedDays = (days: string[], xp: number) =>
  db.dailyActivity.createMany({ data: days.map((day) => ({ userId: user.id, day, xp, lessons: 1, goalMet: true })) });

const january = (count: number) => Array.from({ length: count }, (_, i) => `2027-01-${String(i + 1).padStart(2, "0")}`);

describe("recordDailyActivity", () => {
  it("stamps the goal as met when the day's XP reaches it, and never unstamps it", async () => {
    const day = "2027-01-01";
    const below = await db.$transaction((tx) => recordDailyActivity(tx, user, day, { xp: 15, lessons: 1 }));
    expect(below).toMatchObject({ xp: 15, lessons: 1, goalMet: false });
    const reached = await db.$transaction((tx) => recordDailyActivity(tx, user, day, { xp: 5, lessons: 0 }));
    expect(reached).toMatchObject({ xp: 20, lessons: 1, goalMet: true });
    // A goal raised later doesn't rewrite the day.
    const later = await db.$transaction((tx) =>
      recordDailyActivity(tx, { ...user, dailyGoalXp: 50 }, day, { xp: 1, lessons: 0 }),
    );
    expect(later.goalMet).toBe(true);
  });

  it("stamps a first row that reaches the goal at once", async () => {
    const row = await db.$transaction((tx) => recordDailyActivity(tx, user, "2027-01-02", { xp: 25, lessons: 1 }));
    expect(row.goalMet).toBe(true);
  });
});

describe("stampGoalIfReached", () => {
  // 20:00 on 20 January in Manila.
  const day = "2027-01-20";
  const lowered = (goal: number) =>
    db.$transaction(async (tx) => {
      await lockLearner(tx, user.id);
      await stampGoalIfReached(tx, { id: user.id, dailyGoalXp: goal, timezone: TZ }, MID_JANUARY);
      return tx.dailyActivity.findUniqueOrThrow({ where: { userId_day: { userId: user.id, day } } });
    });

  it("stamps today when a lowered goal is already reached, and never clears it", async () => {
    // 30 XP earned against a goal of 50: not met.
    await db.dailyActivity.create({ data: { userId: user.id, day, xp: 30, lessons: 2 } });
    expect((await lowered(50)).goalMet).toBe(false);
    expect((await lowered(20)).goalMet).toBe(true);
    expect((await lowered(50)).goalMet).toBe(true);
  });

  it("does nothing on a day without activity", async () => {
    await db.$transaction(async (tx) => {
      await lockLearner(tx, user.id);
      await stampGoalIfReached(tx, { id: user.id, dailyGoalXp: 10, timezone: TZ }, MID_JANUARY);
    });
    expect(await db.dailyActivity.count({ where: { userId: user.id } })).toBe(0);
  });
});

describe("monthly challenge", () => {
  it("January 2027 is the XP challenge, which the tests below rely on", () => {
    expect(monthlyChallenge("2027-01")).toMatchObject({ key: "monthly_xp", target: 500 });
  });

  it("sums only the learner's own local month and counts the days left", async () => {
    // A December day in Manila does not count toward January.
    await seedDays(["2026-12-31"], 400);
    await seedDays(january(3), 30);
    const view = await getMonthlyChallenge(user, NEW_YEAR);
    expect(view).toMatchObject({
      month: "2027-01",
      key: "monthly_xp",
      title: "Earn 500 XP in January",
      progress: 90,
      target: 500,
      complete: false,
      earned: false,
      gems: MONTHLY_GEMS,
      daysLeft: 31,
    });
    expect((await getMonthlyChallenge(user, MID_JANUARY)).daysLeft).toBe(12);
  });

  it("pays once and records a badge when the challenge is complete", async () => {
    await seedDays(january(20), 25);
    expect((await sync(MID_JANUARY)).award).toMatchObject({ month: "2027-01", gems: MONTHLY_GEMS });
    expect((await sync(MID_JANUARY)).award).toBeNull();

    const credits = await db.gemTransaction.findMany({ where: { userId: user.id, reason: "MONTHLY_CHALLENGE" } });
    expect(credits).toEqual([expect.objectContaining({ amount: MONTHLY_GEMS, sourceKey: monthlyKey("2027-01") })]);
    expect(await db.monthlyBadge.findMany({ where: { userId: user.id } })).toEqual([
      expect.objectContaining({ month: "2027-01", challengeKey: "monthly_xp" }),
    ]);
    expect((await getMonthlyChallenge(user, MID_JANUARY)).earned).toBe(true);
    await expectLedgerConsistent(user.id);
  });

  it("pays nothing while the challenge is short of its target", async () => {
    await seedDays(january(19), 25); // 475 XP
    expect((await sync(MID_JANUARY)).award).toBeNull();
    expect(await db.monthlyBadge.count({ where: { userId: user.id } })).toBe(0);
  });

  it("is paid by any reward path, because the achievement sync settles it first", async () => {
    await seedDays(january(20), 25);
    const out = await db.$transaction(async (tx) => {
      await lockLearner(tx, user.id);
      const fresh = await tx.user.findUniqueOrThrow({ where: { id: user.id } });
      return syncAchievementsInTx(tx, fresh, MID_JANUARY);
    });
    expect(out.monthly).toMatchObject({ month: "2027-01", gems: MONTHLY_GEMS });
    expect(out.balance).toBe(MONTHLY_GEMS);
    await expectLedgerConsistent(user.id);
  });

  it("keeps past badges, newest first, and shows nothing for a missed month", async () => {
    await db.monthlyBadge.createMany({
      data: [
        { userId: user.id, month: "2026-10", challengeKey: "monthly_sessions" },
        { userId: user.id, month: "2026-12", challengeKey: "monthly_quests" },
      ],
    });
    expect(await getMonthlyBadges(user.id)).toEqual([
      { month: "2026-12", label: "December 2026", title: "Complete 30 daily quests in December" },
      { month: "2026-10", label: "October 2026", title: "Finish 30 lessons or practice sessions in October" },
    ]);
  });
});
