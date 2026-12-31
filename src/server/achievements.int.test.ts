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
import { getAchievements, syncAchievementsInTx } from "./achievements";
import { lockLearner } from "./lock";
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

/** What `completeAttempt` and `claimQuest` do at their end: lock, read the user, sync. */
const syncAchievements = (userId: string, now: Date = new Date()) =>
  db.$transaction(async (tx) => {
    await lockLearner(tx, userId);
    const u = await tx.user.findUniqueOrThrow({
      where: { id: userId },
      select: { id: true, gems: true, timezone: true },
    });
    return (await syncAchievementsInTx(tx, u, now)).unlocked;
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
      leagueWins: 0,
      leagueTier: 0,
      following: 0,
      challengeBest: 0,
      boosts: 0,
      crownedUnits: 0,
      stories: 0,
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

  it("counts the distinct stories read", async () => {
    const stories = await db.story.findMany({ take: 2, select: { id: true } });
    expect(stories).toHaveLength(2);
    const at = new Date();
    await db.storyProgress.createMany({
      data: stories.map(({ id }) => ({
        userId: user.id,
        storyId: id,
        firstCompletedAt: at,
        lastCompletedAt: at,
        timesCompleted: 3,
        bestCorrect: 5,
        bestTotal: 5,
        xpAwarded: 30,
      })),
    });
    expect((await loadAchievementStats(db, user.id)).stories).toBe(2);
    await db.storyProgress.deleteMany({ where: { userId: user.id } });
  });

  it("counts a word once the lesson that introduces it is finished, and never a word no lesson teaches", async () => {
    const skill = await db.skill.findFirstOrThrow({
      where: { slug: "pagbati" },
      include: { lessons: { orderBy: { order: "asc" } } },
    });
    const finish = (id: string) => db.lessonProgress.create({ data: { userId: user.id, lessonId: id } });
    expect((await loadAchievementStats(db, user.id)).words).toBe(0);
    // Pagbati: lesson 1 introduces hindi, kumusta, mabuti, oo, salamat; lesson 2 five more.
    await finish(skill.lessons[0].id);
    expect((await loadAchievementStats(db, user.id)).words).toBe(5);
    await finish(skill.lessons[1].id);
    expect((await loadAchievementStats(db, user.id)).words).toBe(10);

    // A word in the skill's list that no lesson teaches is not learned, even with every lesson done.
    const stray = await db.word.create({
      data: { skillId: skill.id, tagalog: `stray${Date.now()}`, english: "x", partOfSpeech: "noun" },
    });
    try {
      expect((await loadAchievementStats(db, user.id)).words).toBe(10);
    } finally {
      await db.word.delete({ where: { id: stray.id } });
    }
  });

  it("counts a mastered pattern, not one decayed past mastery, and keeps its unlock", async () => {
    const skill = await db.skill.findFirstOrThrow({ include: { unit: true } });
    const pattern = await db.grammarPattern.create({
      data: {
        courseId: skill.unit.courseId,
        slug: `ach-pattern-${Date.now()}`,
        order: 9000 + Math.floor(Math.random() * 90_000),
        title: "Fixture",
        card: {},
        lessonId,
      },
    });
    try {
      const now = new Date("2026-06-15T10:00:00Z");
      const progress = { userId: user.id, patternId: pattern.id, attempts: 10, strength: 0.95 };
      await db.patternProgress.create({ data: { ...progress, lastPracticedAt: now } });
      expect((await loadAchievementStats(db, user.id, now)).grammarMastered).toBe(1);
      await syncAchievements(user.id, now);
      expect(await unlockKeys(user.id)).toContain("grammarian:1");

      // 200 days on, strength has decayed far below "mastered": the stat falls, the badge stays.
      const later = new Date(now.getTime() + 200 * 86_400_000);
      expect((await loadAchievementStats(db, user.id, later)).grammarMastered).toBe(0);
      expect(await syncAchievements(user.id, later)).toEqual([]);
      const g = (await getAchievements(user.id, later)).find((a) => a.key === "grammarian")!;
      expect(g.tier).toBe(1);

      // Too few attempts is never mastered, however strong.
      await db.patternProgress.update({
        where: { userId_patternId: { userId: user.id, patternId: pattern.id } },
        data: { attempts: 3, lastPracticedAt: later },
      });
      expect((await loadAchievementStats(db, user.id, later)).grammarMastered).toBe(0);
    } finally {
      await db.grammarPattern.delete({ where: { id: pattern.id } });
    }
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
    const achievements = await getAchievements(user.id);
    expect(achievements.find((a) => a.key === "sage")).toMatchObject({ tier: 1, target: 500 });
  });
});

describe("getAchievements", () => {
  it("is read-only: reached tiers show as pending and nothing is written or paid", async () => {
    await db.user.update({ where: { id: user.id }, data: { totalXp: 600 } });
    const achievements = await getAchievements(user.id);
    const sage = achievements.find((a) => a.key === "sage")!;
    expect(sage).toMatchObject({ tier: 2, target: 1000 });
    expect(sage.pending.map((p) => p.tier)).toEqual([1, 2]);
    expect(sage.unlockedAt).toEqual([null, null, null, null, null]);
    expect(await unlockKeys(user.id)).toEqual([]);
    expect(await gemsOf(user.id)).toBe(0);
    expect(await db.gemTransaction.count({ where: { userId: user.id } })).toBe(0);
  });

  it("stops listing a tier as pending once a sync records it", async () => {
    await db.user.update({ where: { id: user.id }, data: { totalXp: 120 } });
    await syncAchievements(user.id);
    const sage = (await getAchievements(user.id)).find((a) => a.key === "sage")!;
    expect(sage.pending).toEqual([]);
    expect(sage.unlockedAt[0]).toBeInstanceOf(Date);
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

  it("pays a tier once when a completion and a quest claim cross it together", async () => {
    const now = new Date("2026-06-15T10:00:00Z");
    const id = pickUserDrawing(dayKey(now, TZ));
    await db.user.create({ data: { id, email: `${id}@test.local`, name: "Q", passwordHash: "x", timezone: TZ } });
    // Four claims already: the fifth, made by either path's sync, crosses Quest Master tier 1.
    for (let i = 0; i < 4; i++) await grantGems(id, 5);
    await completed(id, now);
    const attempt = await inProgressAttempt(id);
    const [done, claimed] = await Promise.all([
      completeAttempt(id, attempt.id, now),
      claimQuest(id, "finish_session", now),
    ]);
    const keys = [...done.achievements, ...claimed.achievements].map((a) => `${a.key}:${a.tier}`);
    expect(keys.filter((k) => k === "quest_master:1")).toHaveLength(1);
    expect(new Set(keys).size).toBe(keys.length);
    expect((await unlockKeys(id)).filter((k) => k === "quest_master:1")).toHaveLength(1);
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
