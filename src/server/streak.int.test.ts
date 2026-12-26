/**
 * Integration tests for lazy streak-freeze settlement (spec §3 examples 1 and 3, plus concurrency).
 */
import { beforeEach, describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import type { User } from "@/generated/prisma/client";
import { settleStreakFreezes } from "./streak";

let user: User;
let n = 0;

/** Noon UTC on a December 2026 day; the learner's timezone is UTC so local days match. */
const at = (day: number) => new Date(Date.UTC(2026, 11, day, 12));

beforeEach(async () => {
  user = await db.user.create({
    data: {
      email: `streak${Date.now()}-${n++}@test.local`,
      name: "Streak Learner",
      passwordHash: "x",
      timezone: "UTC",
      currentStreak: 10,
      longestStreak: 10,
      lastStreakDay: "2026-12-07",
    },
  });
});

const fresh = () => db.user.findUniqueOrThrow({ where: { id: user.id } });
const frozenDays = async () =>
  (await db.streakFreezeUse.findMany({ where: { userId: user.id }, orderBy: { day: "asc" } })).map((r) => r.day);

describe("settleStreakFreezes", () => {
  it("bridging writes freeze days and moves lastStreakDay", async () => {
    await db.user.update({ where: { id: user.id }, data: { streakFreezes: 1 } });
    const settled = await settleStreakFreezes(await fresh(), at(9));
    expect(settled).toMatchObject({ streakFreezes: 0, lastStreakDay: "2026-12-08", currentStreak: 10 });
    expect(await frozenDays()).toEqual(["2026-12-08"]);
    expect(await fresh()).toMatchObject({ streakFreezes: 0, lastStreakDay: "2026-12-08" });
  });

  it("a broken streak records streakBrokenOn and keeps the freezes", async () => {
    await db.user.update({ where: { id: user.id }, data: { streakFreezes: 2 } });
    const settled = await settleStreakFreezes(await fresh(), at(11));
    expect(settled).toMatchObject({ streakFreezes: 2, streakBrokenOn: "2026-12-11", lastStreakDay: "2026-12-07" });
    expect(await frozenDays()).toEqual([]);
    expect((await fresh()).streakBrokenOn).toBe("2026-12-11");
  });

  it("a stale user never clobbers what committed since it was read", async () => {
    await db.user.update({ where: { id: user.id }, data: { streakFreezes: 1 } });
    const stale = await fresh();
    await settleStreakFreezes(stale, at(9)); // settles Dec 8, freezes 1 -> 0
    await db.user.update({ where: { id: user.id }, data: { streakFreezes: 1 } }); // a purchase lands

    // The stale copy still says "bridge Dec 8 with the last freeze"; the re-read under the lock must win.
    const result = await settleStreakFreezes(stale, at(9));
    expect(result).toMatchObject({ streakFreezes: 1, lastStreakDay: "2026-12-08" });
    expect(await fresh()).toMatchObject({ streakFreezes: 1, lastStreakDay: "2026-12-08" });
    expect(await frozenDays()).toEqual(["2026-12-08"]);
  });

  it("a freeze bought between the stale read and the settlement is not wiped out", async () => {
    await db.user.update({ where: { id: user.id }, data: { streakFreezes: 1 } });
    const stale = await fresh();
    await db.user.update({ where: { id: user.id }, data: { streakFreezes: 2 } }); // a purchase lands after the read

    // Settlement bridges Dec 8 with one freeze: from the row re-read under the lock that leaves 1, not 0.
    const result = await settleStreakFreezes(stale, at(9));
    expect(result).toMatchObject({ streakFreezes: 1, lastStreakDay: "2026-12-08" });
    expect(await fresh()).toMatchObject({ streakFreezes: 1, lastStreakDay: "2026-12-08" });
    expect(await frozenDays()).toEqual(["2026-12-08"]);
  });

  it("parallel settlements agree with the stored row and write one set of freeze days", async () => {
    await db.user.update({ where: { id: user.id }, data: { streakFreezes: 2 } });
    const stale = await fresh();
    const results = await Promise.all([settleStreakFreezes(stale, at(10)), settleStreakFreezes(stale, at(10))]);
    const stored = await fresh();
    for (const r of results) expect(r).toMatchObject({ streakFreezes: 0, lastStreakDay: stored.lastStreakDay });
    expect(await frozenDays()).toEqual(["2026-12-08", "2026-12-09"]);
    expect(stored.streakFreezes).toBe(0);
  });

  it("returns null when the user was deleted meanwhile", async () => {
    const stale = await fresh();
    await db.user.delete({ where: { id: user.id } });
    expect(await settleStreakFreezes({ ...stale, streakFreezes: 1 }, at(9))).toBeNull();
  });

  it("a settled learner costs no query", async () => {
    // Nothing is missed on the 8th, so the very same object comes back (no transaction, no re-read).
    expect(await settleStreakFreezes(user, at(8))).toBe(user);
  });
});
