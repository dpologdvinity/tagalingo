/**
 * Integration tests for Double XP: buying a boost (CAS ledger, idempotent, refused while one runs),
 * the doubled XP rows during the window and not outside it, and the free boost for claiming all three
 * daily quests (once a day). Every test passes an explicit `now`.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { db } from "@/lib/db";
import type { User } from "@/generated/prisma/client";
import { BOOST } from "@/lib/game/boost";
import { dailyQuests, QUEST_TIERS } from "@/lib/game/quests";
import { dayKey } from "@/lib/game/streak";
import { unlockAllAchievementsSilently } from "@/test/achievements";
import { expectLedgerConsistent, grantGems } from "@/test/ledger";
import { getLearnerStats } from "./learner";
import { completeAttempt } from "./lessons";
import { claimQuest, getDayActivity } from "./quests";
import { RewardsError } from "./rewards-error";
import { buyShopItem, getShopView } from "./shop";

const NOW = new Date("2026-12-09T12:00:00Z"); // timezone UTC, so the local day is 2026-12-09
const MIN = 60_000;
let lessonId: string;
let user: User;
let n = 0;

beforeAll(async () => {
  const skill = await db.skill.findFirstOrThrow();
  // A lesson with no approved exercises: an attempt on it can be completed without playing.
  lessonId = (
    await db.lesson.create({
      data: { skillId: skill.id, order: 8000 + Math.floor(Math.random() * 90_000), title: "Boost fixture" },
    })
  ).id;
});

beforeEach(async () => {
  user = await db.user.create({
    data: { email: `boost${Date.now()}-${n++}@test.local`, name: "Booster", passwordHash: "x", timezone: "UTC" },
  });
  await unlockAllAchievementsSilently(user.id); // these tests assert exact gem totals
});

afterAll(async () => {
  await db.lesson.delete({ where: { id: lessonId } });
  await db.$disconnect();
});

const fresh = () => db.user.findUniqueOrThrow({ where: { id: user.id } });
async function refusal(promise: Promise<unknown>): Promise<string> {
  const error = await promise.then(
    () => null,
    (e: unknown) => e,
  );
  expect(error).toBeInstanceOf(RewardsError);
  return (error as RewardsError).code;
}

/** An in-progress attempt on the fixture lesson (or a practice), completed by `completeAttempt`. */
async function open(kind: "LESSON" | "PRACTICE" = "LESSON", at = NOW) {
  return db.lessonAttempt.create({
    data: { userId: user.id, kind, lessonId: kind === "LESSON" ? lessonId : null, startedAt: at, exerciseIds: [] },
  });
}

describe("buying a boost", () => {
  it("debits the price, opens a window of the boost length and records the grant", async () => {
    await grantGems(user.id, 150);
    const result = await buyShopItem(user.id, "xp_boost", randomUUID(), NOW);
    expect(result).toMatchObject({ gems: 150 - BOOST.price, alreadyDone: false });
    expect(result.xpBoostUntil).toEqual(new Date(NOW.getTime() + BOOST.minutes * MIN));
    expect((await fresh()).xpBoostUntil).toEqual(result.xpBoostUntil);
    expect(await db.xpBoostGrant.count({ where: { userId: user.id } })).toBe(1);
    const row = await db.gemTransaction.findFirstOrThrow({ where: { userId: user.id, reason: "XP_BOOST" } });
    expect(row).toMatchObject({ amount: -BOOST.price, balanceAfter: 150 - BOOST.price });
    await expectLedgerConsistent(user.id);
  });

  it("is refused while a boost runs, without charging", async () => {
    await grantGems(user.id, 300);
    await buyShopItem(user.id, "xp_boost", randomUUID(), NOW);
    expect(await refusal(buyShopItem(user.id, "xp_boost", randomUUID(), new Date(NOW.getTime() + MIN)))).toBe(
      "boost_running",
    );
    expect((await fresh()).gems).toBe(300 - BOOST.price);
    expect(await db.xpBoostGrant.count({ where: { userId: user.id } })).toBe(1);
    await expectLedgerConsistent(user.id);
  });

  it("can be bought again once the window has ended", async () => {
    await grantGems(user.id, 300);
    await buyShopItem(user.id, "xp_boost", randomUUID(), NOW);
    const later = new Date(NOW.getTime() + BOOST.minutes * MIN + 1);
    const again = await buyShopItem(user.id, "xp_boost", randomUUID(), later);
    expect(again.xpBoostUntil).toEqual(new Date(later.getTime() + BOOST.minutes * MIN));
    expect((await fresh()).gems).toBe(300 - 2 * BOOST.price);
  });

  it("charges once for a repeated request id", async () => {
    await grantGems(user.id, 300);
    const requestId = randomUUID();
    await buyShopItem(user.id, "xp_boost", requestId, NOW);
    const repeat = await buyShopItem(user.id, "xp_boost", requestId, NOW);
    expect(repeat).toMatchObject({ alreadyDone: true, gems: 300 - BOOST.price });
    expect(await db.gemTransaction.count({ where: { userId: user.id, reason: "XP_BOOST" } })).toBe(1);
    expect(await db.xpBoostGrant.count({ where: { userId: user.id } })).toBe(1);
  });

  it("sells one boost when two different requests race", async () => {
    await grantGems(user.id, 500);
    const results = await Promise.allSettled([
      buyShopItem(user.id, "xp_boost", randomUUID(), NOW),
      buyShopItem(user.id, "xp_boost", randomUUID(), NOW),
    ]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect((results.find((r) => r.status === "rejected") as PromiseRejectedResult).reason).toMatchObject({
      code: "boost_running",
    });
    expect((await fresh()).gems).toBe(500 - BOOST.price);
    await expectLedgerConsistent(user.id);
  });

  it("is refused for a short balance, naming what is missing", async () => {
    await grantGems(user.id, 40);
    expect(await refusal(buyShopItem(user.id, "xp_boost", randomUUID(), NOW))).toBe("not_enough_gems");
    expect((await fresh()).xpBoostUntil).toBeNull();
  });

  it("shows in the shop view while it runs, with the item disabled", async () => {
    await grantGems(user.id, 300);
    await buyShopItem(user.id, "xp_boost", randomUUID(), NOW);
    const view = await getShopView(await fresh(), new Date(NOW.getTime() + MIN));
    expect(view.xpBoostUntil).toBe(new Date(NOW.getTime() + BOOST.minutes * MIN).toISOString());
    expect(view.items.find((i) => i.id === "xp_boost")?.check).toEqual({ ok: false, reason: "boost_running" });
    const after = await getShopView(await fresh(), new Date(NOW.getTime() + (BOOST.minutes + 1) * MIN));
    expect(after.xpBoostUntil).toBeNull();
    expect(after.items.find((i) => i.id === "xp_boost")?.check).toEqual({ ok: true });
  });

  it("unlocks Overdrive's first tier", async () => {
    await db.achievementUnlock.deleteMany({ where: { userId: user.id, achievementKey: "overdrive" } });
    await grantGems(user.id, 300);
    await buyShopItem(user.id, "xp_boost", randomUUID(), NOW);
    expect(
      await db.achievementUnlock.findMany({ where: { userId: user.id, achievementKey: "overdrive" } }),
    ).toHaveLength(1);
  });
});

describe("XP during a boost", () => {
  it("doubles a lesson's XP as a separate boost event and counts it everywhere", async () => {
    await db.user.update({ where: { id: user.id }, data: { xpBoostUntil: new Date(NOW.getTime() + MIN) } });
    const attempt = await open();
    const result = await completeAttempt(user.id, attempt.id, NOW);

    expect(result.boostBonus).toBe(result.xp.total);
    expect(result.todayXp).toBe(result.xp.total * 2);
    const events = await db.xpEvent.findMany({ where: { userId: user.id }, orderBy: { reason: "asc" } });
    expect(events.map((e) => [e.reason, e.amount])).toEqual([
      ["boost", result.xp.total],
      ["lesson", result.xp.total],
    ]);
    expect((await fresh()).totalXp).toBe(result.xp.total * 2);
    const day = await db.dailyActivity.findUniqueOrThrow({
      where: { userId_day: { userId: user.id, day: dayKey(NOW, "UTC") } },
    });
    expect(day.xp).toBe(result.xp.total * 2);
    // The attempt keeps the base XP; the bonus is the separate boost event.
    expect((await db.lessonAttempt.findUniqueOrThrow({ where: { id: attempt.id } })).xpAwarded).toBe(result.xp.total);
  });

  it("doubles practice XP too", async () => {
    await db.user.update({ where: { id: user.id }, data: { xpBoostUntil: new Date(NOW.getTime() + MIN) } });
    const result = await completeAttempt(user.id, (await open("PRACTICE")).id, NOW);
    expect(result.boostBonus).toBe(result.xp.total);
    expect(await db.xpEvent.count({ where: { userId: user.id, reason: "boost" } })).toBe(1);
  });

  it("adds nothing once the window has ended, or when there never was one", async () => {
    await db.user.update({ where: { id: user.id }, data: { xpBoostUntil: new Date(NOW.getTime() - 1) } });
    const result = await completeAttempt(user.id, (await open()).id, NOW);
    expect(result.boostBonus).toBe(0);
    expect(await db.xpEvent.count({ where: { userId: user.id, reason: "boost" } })).toBe(0);
    expect((await fresh()).totalXp).toBe(result.xp.total);
  });

  it("judges the window at completion time, not when the session began", async () => {
    const start = new Date(NOW.getTime() - 20 * MIN);
    await db.user.update({ where: { id: user.id }, data: { xpBoostUntil: new Date(NOW.getTime() - 10 * MIN) } });
    const result = await completeAttempt(user.id, (await open("LESSON", start)).id, NOW);
    expect(result.boostBonus).toBe(0);
  });

  it("counts the bonus toward the weekly total and the XP quests", async () => {
    await db.user.update({ where: { id: user.id }, data: { xpBoostUntil: new Date(NOW.getTime() + MIN) } });
    const result = await completeAttempt(user.id, (await open()).id, NOW);
    const stats = await getLearnerStats(await fresh(), NOW);
    expect(stats.weeklyXp).toBe(result.xp.total * 2);
    expect(stats.todayXp).toBe(result.xp.total * 2);
    expect((await getDayActivity(db, user, NOW)).xp).toBe(result.xp.total * 2);
  });
});

describe("the free boost for all three daily quests", () => {
  /** A user id whose three quests are all completable from attempts and XP rows alone. */
  async function questUser(timezone = "UTC", at = NOW): Promise<User> {
    const today = dayKey(at, timezone);
    const easy = ["finish_session", "earn_xp_15"];
    const medium = ["lessons_2", "earn_xp_30"];
    const hard = ["perfect_lesson", "lessons_3", "earn_xp_50"];
    for (let i = 0; i < 2000; i++) {
      const id = `boostq-${Date.now()}-${n++}-${i}`;
      const keys = dailyQuests(id, today).map((q) => q.key as string);
      if (easy.includes(keys[0]!) && medium.includes(keys[1]!) && hard.includes(keys[2]!)) {
        return db.user.create({
          data: { id, email: `${id}@test.local`, name: "Quester", passwordHash: "x", timezone },
        });
      }
    }
    throw new Error("no user id draws completable quests");
  }

  async function finishEverything(u: User, at = NOW): Promise<void> {
    for (let i = 0; i < 3; i++) {
      await db.lessonAttempt.create({
        data: {
          userId: u.id,
          kind: "LESSON",
          lessonId,
          status: "COMPLETED",
          mistakes: 0,
          startedAt: at,
          completedAt: at,
        },
      });
    }
    await db.xpEvent.create({ data: { userId: u.id, amount: 60, reason: "lesson", createdAt: at } });
  }

  it("grants the boost on the third claim only, once per day", async () => {
    user = await questUser();
    await unlockAllAchievementsSilently(user.id);
    await finishEverything(user);
    const keys = dailyQuests(user.id, dayKey(NOW, "UTC")).map((q) => q.key);
    expect(keys).toHaveLength(QUEST_TIERS.length);

    expect((await claimQuest(user.id, keys[0] as never, NOW)).boostMinutes).toBe(0);
    expect((await claimQuest(user.id, keys[1] as never, NOW)).boostMinutes).toBe(0);
    expect((await fresh()).xpBoostUntil).toBeNull();
    expect((await claimQuest(user.id, keys[2] as never, NOW)).boostMinutes).toBe(BOOST.questMinutes);
    expect((await fresh()).xpBoostUntil).toEqual(new Date(NOW.getTime() + BOOST.questMinutes * MIN));
    expect(await db.xpBoostGrant.findMany({ where: { userId: user.id }, select: { sourceKey: true } })).toEqual([
      { sourceKey: "quests:2026-12-09" },
    ]);

    // A repeated claim is refused and grants nothing more.
    expect(await refusal(claimQuest(user.id, keys[2] as never, NOW))).toBe("already_claimed");
    expect(await db.xpBoostGrant.count({ where: { userId: user.id } })).toBe(1);
    await expectLedgerConsistent(user.id);
  });

  it("extends a running boost instead of losing the free grant", async () => {
    user = await questUser();
    await unlockAllAchievementsSilently(user.id);
    await finishEverything(user);
    await db.user.update({ where: { id: user.id }, data: { xpBoostUntil: new Date(NOW.getTime() + 5 * MIN) } });
    for (const q of dailyQuests(user.id, dayKey(NOW, "UTC"))) await claimQuest(user.id, q.key as never, NOW);
    expect((await fresh()).xpBoostUntil).toEqual(new Date(NOW.getTime() + (5 + BOOST.questMinutes) * MIN));
  });

  it("grants once when the last two claims race", async () => {
    user = await questUser();
    await unlockAllAchievementsSilently(user.id);
    await finishEverything(user);
    const keys = dailyQuests(user.id, dayKey(NOW, "UTC")).map((q) => q.key);
    await claimQuest(user.id, keys[0] as never, NOW);
    const results = await Promise.all([
      claimQuest(user.id, keys[1] as never, NOW),
      claimQuest(user.id, keys[2] as never, NOW),
    ]);
    expect(results.reduce((sum, r) => sum + r.boostMinutes, 0)).toBe(BOOST.questMinutes);
    expect(await db.xpBoostGrant.count({ where: { userId: user.id } })).toBe(1);
  });

  it("keys the daily grant by the learner's local day", async () => {
    const lateEvening = new Date("2026-12-09T16:30:00Z"); // 00:30 on the 10th in Manila, still the 9th in UTC
    user = await questUser("Asia/Manila", lateEvening);
    await unlockAllAchievementsSilently(user.id);
    await finishEverything(user, lateEvening);
    for (const q of dailyQuests(user.id, "2026-12-10")) await claimQuest(user.id, q.key as never, lateEvening);
    expect(await db.xpBoostGrant.findMany({ where: { userId: user.id }, select: { sourceKey: true } })).toEqual([
      { sourceKey: "quests:2026-12-10" },
    ]);
  });
});
