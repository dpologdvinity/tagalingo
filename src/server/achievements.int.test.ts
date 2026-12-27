/**
 * Integration tests for achievements: stats are derived from existing rows, each tier unlocks and pays
 * once (also when completions race), and the gem ledger stays consistent with the balance.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import type { User } from "@/generated/prisma/client";
import { dailyQuests } from "@/lib/game/quests";
import { dayKey } from "@/lib/game/streak";
import { expectLedgerConsistent, grantGems } from "@/test/ledger";
import { loadAchievementStats } from "./achievement-stats";
import { getAchievements, syncAchievements } from "./achievements";
import { completeAttempt } from "./lessons";
import { claimQuest } from "./quests";

const TZ = "Asia/Manila"; // UTC+8, no DST
/** 12:00 in Manila: outside the Night Owl and Early Bird windows, so only the lesson itself unlocks things. */
const NOON = new Date("2026-06-15T04:00:00Z");
let lessonId: string;
let user: User;
let n = 0;

beforeAll(async () => {
  const skill = await db.skill.findFirstOrThrow();
  // A lesson with no approved exercises: its attempts complete without answers, so these tests need no player.
  const lesson = await db.lesson.create({
    data: { skillId: skill.id, order: 9000 + Math.floor(Math.random() * 90_000), title: "Achievements fixture" },
  });
  lessonId = lesson.id;
});

beforeEach(async () => {
  user = await db.user.create({
    data: { email: `ach${Date.now()}-${n++}@test.local`, name: "Ach Learner", passwordHash: "x", timezone: TZ },
  });
});

afterAll(async () => {
  await db.lesson.delete({ where: { id: lessonId } });
  await db.$disconnect();
});

const unlockKeys = async (userId: string) =>
  (
    await db.achievementUnlock.findMany({ where: { userId }, orderBy: [{ achievementKey: "asc" }, { tier: "asc" }] })
  ).map((u) => `${u.achievementKey}:${u.tier}`);

const gemsOf = async (userId: string) => (await db.user.findUniqueOrThrow({ where: { id: userId } })).gems;

const inProgressAttempt = (userId: string) =>
  db.lessonAttempt.create({ data: { userId, kind: "LESSON", lessonId, status: "IN_PROGRESS" } });

const completed = (userId: string, completedAt: Date, data: { mistakes?: number; kind?: "LESSON" | "PRACTICE" } = {}) =>
  db.lessonAttempt.create({
    data: {
      userId,
      kind: data.kind ?? "LESSON",
      lessonId: data.kind === "PRACTICE" ? null : lessonId,
      status: "COMPLETED",
      mistakes: data.mistakes ?? 0,
      startedAt: completedAt,
      completedAt,
    },
  });

describe("loadAchievementStats", () => {
  it("is all zero for a new learner", async () => {
    expect(await loadAchievementStats(db, user.id)).toEqual({
      streakDays: 0,
      totalXp: 0,
      lessons: 0,
      perfectLessons: 0,
      quests: 0,
      grammarMastered: 0,
      words: 0,
      nightLessons: 0,
      morningLessons: 0,
      practices: 0,
    });
  });

  it("counts completed attempts by kind and perfection, ignoring failed and unfinished ones", async () => {
    const at = new Date("2026-06-15T10:00:00Z");
    await completed(user.id, at, { mistakes: 0 });
    await completed(user.id, at, { mistakes: 2 });
    await completed(user.id, at, { kind: "PRACTICE" });
    await db.lessonAttempt.create({ data: { userId: user.id, kind: "LESSON", lessonId, status: "FAILED" } });
    await inProgressAttempt(user.id);
    const stats = await loadAchievementStats(db, user.id);
    expect(stats).toMatchObject({ lessons: 2, perfectLessons: 1, practices: 1 });
  });

  it("reads the clock in the learner's timezone for Night Owl and Early Bird", async () => {
    // 22:30, 03:59 and 06:00 in Manila (UTC+8), plus 12:00 which counts for neither.
    for (const iso of ["2026-06-15T14:30:00Z", "2026-06-15T19:59:00Z", "2026-06-14T22:00:00Z", "2026-06-15T04:00:00Z"])
      await completed(user.id, new Date(iso));
    const stats = await loadAchievementStats(db, user.id);
    expect(stats).toMatchObject({ nightLessons: 2, morningLessons: 1 });
  });

  it("takes the longer of the current and longest streak and counts quest claims from the ledger", async () => {
    await db.user.update({ where: { id: user.id }, data: { currentStreak: 9, longestStreak: 4, totalXp: 42 } });
    await grantGems(user.id, 5);
    await grantGems(user.id, 5);
    expect(await loadAchievementStats(db, user.id)).toMatchObject({ streakDays: 9, totalXp: 42, quests: 2 });
  });
});

describe("syncAchievements", () => {
  it("unlocks nothing for a new learner", async () => {
    expect(await syncAchievements(user.id)).toEqual([]);
    expect(await unlockKeys(user.id)).toEqual([]);
    expect(await gemsOf(user.id)).toBe(0);
  });

  it("records every reached tier, pays their gems under the ledger key, and is idempotent", async () => {
    await db.user.update({ where: { id: user.id }, data: { totalXp: 600, longestStreak: 8 } });
    const first = await syncAchievements(user.id);
    expect(first.map((u) => `${u.key}:${u.tier}`).sort()).toEqual(["sage:1", "sage:2", "wildfire:1", "wildfire:2"]);
    const gems = first.reduce((sum, u) => sum + u.gems, 0);
    expect(gems).toBeGreaterThan(0);
    expect(await gemsOf(user.id)).toBe(gems);
    expect(await unlockKeys(user.id)).toEqual(["sage:1", "sage:2", "wildfire:1", "wildfire:2"]);
    const rows = await db.gemTransaction.findMany({ where: { userId: user.id } });
    expect(rows.map((r) => r.sourceKey).sort()).toEqual([
      "achievement:sage:1",
      "achievement:sage:2",
      "achievement:wildfire:1",
      "achievement:wildfire:2",
    ]);
    expect(rows.every((r) => r.reason === "ACHIEVEMENT")).toBe(true);

    expect(await syncAchievements(user.id)).toEqual([]);
    expect(await gemsOf(user.id)).toBe(gems);
    await expectLedgerConsistent(user.id);
  });

  it("pays each tier once when two syncs race", async () => {
    await db.user.update({ where: { id: user.id }, data: { totalXp: 150 } });
    const [a, b] = await Promise.all([syncAchievements(user.id), syncAchievements(user.id)]);
    expect(a.length + b.length).toBe(1);
    expect(await unlockKeys(user.id)).toEqual(["sage:1"]);
    await expectLedgerConsistent(user.id);
  });

  it("keeps a badge whose stat later falls, and pays nothing again", async () => {
    await db.user.update({ where: { id: user.id }, data: { totalXp: 120 } });
    await syncAchievements(user.id);
    await db.user.update({ where: { id: user.id }, data: { totalXp: 10 } });
    expect(await syncAchievements(user.id)).toEqual([]);
    const { achievements } = await getAchievements(user.id);
    expect(achievements.find((a) => a.key === "sage")).toMatchObject({ tier: 1, target: 500 });
  });
});

describe("completeAttempt", () => {
  it("reports the tiers a first lesson unlocks and folds their gems into the balance", async () => {
    const attempt = await inProgressAttempt(user.id);
    const result = await completeAttempt(user.id, attempt.id, NOON);
    // A perfect lesson with nothing else behind it: Sharpshooter tier 1 is the only unlock.
    expect(result.achievements.map((a) => `${a.key}:${a.tier}`)).toEqual(["sharpshooter:1"]);
    expect(result.gems.balance).toBe(result.gems.total + result.achievements[0].gems);
    expect(await gemsOf(user.id)).toBe(result.gems.balance);
    await expectLedgerConsistent(user.id);
  });

  it("pays each tier once when two completions race", async () => {
    const attempts = [await inProgressAttempt(user.id), await inProgressAttempt(user.id)];
    const results = await Promise.all(attempts.map((a) => completeAttempt(user.id, a.id, NOON)));
    const keys = results.flatMap((r) => r.achievements.map((a) => `${a.key}:${a.tier}`));
    expect(new Set(keys).size).toBe(keys.length);
    expect(keys).toContain("sharpshooter:1");
    expect(await unlockKeys(user.id)).toEqual([...keys].sort());
    await expectLedgerConsistent(user.id);
  });
});

describe("claimQuest", () => {
  it("unlocks Quest Master tier 1 on the fifth claim", async () => {
    const now = new Date("2026-06-15T10:00:00Z");
    // Ids are free to choose, so pick one whose quests today include the easy "finish a session" quest.
    const id = pickUserDrawing(dayKey(now, TZ));
    await db.user.create({ data: { id, email: `${id}@test.local`, name: "Q", passwordHash: "x", timezone: TZ } });
    for (let i = 0; i < 4; i++) await grantGems(id, 5);
    await completed(id, now);
    const claimed = await claimQuest(id, "finish_session", now);
    expect(claimed.achievements.map((a) => `${a.key}:${a.tier}`)).toContain("quest_master:1");
    await expectLedgerConsistent(id);
  });
});

/** A user id whose daily quests on `day` include finish_session. */
function pickUserDrawing(day: string): string {
  for (let i = 0; i < 1000; i++) {
    const id = `ach-${Date.now()}-${n++}-${i}`;
    if (dailyQuests(id, day).some((q) => q.key === "finish_session")) return id;
  }
  throw new Error("no user id draws finish_session");
}
