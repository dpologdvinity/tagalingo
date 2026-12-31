/**
 * Integration tests for the rewards schema: the CHECK constraints Prisma can't express, the
 * per-learner idempotency key, and the ledger surviving content reloads (no FK to content tables).
 */
import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import { GemReason as PrismaGemReason } from "@/generated/prisma/enums";
import type { GemReason } from "@/lib/game/gems";
import { addDays, dayKey } from "@/lib/game/streak";
import { settleStreakFreezes } from "@/server/streak";
import { getLearnerStats } from "@/server/learner";
import { expectLedgerConsistent, grantGems } from "@/test/ledger";

let userId: string;
let n = 0;

beforeEach(async () => {
  const user = await db.user.create({
    data: { email: `rewards${Date.now()}-${n++}@test.local`, name: "Rewards Learner", passwordHash: "x" },
  });
  userId = user.id;
});

describe("rewards schema", () => {
  it("the Prisma GemReason enum has exactly the values of the game-rule union", () => {
    // Record<GemReason, true> fails to compile when the union gains or loses a member.
    const union: Record<GemReason, true> = {
      LESSON: true,
      PERFECT_LESSON: true,
      QUEST: true,
      STREAK_MILESTONE: true,
      STREAK_FREEZE: true,
      HEART_REFILL: true,
      ACHIEVEMENT: true,
      LEAGUE: true,
      XP_BOOST: true,
      CHECKPOINT: true,
      MONTHLY_CHALLENGE: true,
    };
    expect(Object.values(PrismaGemReason).sort()).toEqual(Object.keys(union).sort());
  });

  it("a negative balance is rejected by the database", async () => {
    await expect(db.$executeRaw`UPDATE "User" SET gems = -1 WHERE id = ${userId}`).rejects.toThrow();
    await expect(db.$executeRaw`UPDATE "User" SET "streakFreezes" = -1 WHERE id = ${userId}`).rejects.toThrow();
  });

  it("a zero-amount ledger row is rejected", async () => {
    await expect(
      db.gemTransaction.create({
        data: {
          userId,
          amount: 0,
          reason: "QUEST",
          sourceKey: "quest:2000-01-01:x",
          day: "2000-01-01",
          balanceAfter: 0,
        },
      }),
    ).rejects.toThrow();
  });

  it("a duplicate sourceKey for one learner is skipped by createMany skipDuplicates", async () => {
    const row = { userId, amount: 5, reason: "LESSON" as const, sourceKey: "lesson:l1:2000-01-01", day: "2000-01-01" };
    const first = await db.gemTransaction.createMany({ data: [{ ...row, balanceAfter: 5 }], skipDuplicates: true });
    const second = await db.gemTransaction.createMany({ data: [{ ...row, balanceAfter: 10 }], skipDuplicates: true });
    expect(first.count).toBe(1);
    expect(second.count).toBe(0);
    expect(await db.gemTransaction.count({ where: { userId } })).toBe(1);
  });

  it("deleting a lesson leaves the ledger intact", async () => {
    const skill = await db.skill.findFirstOrThrow();
    // A unique order per run, and cleanup in finally: a leftover row must not wedge reruns.
    const order = 100_000 + Math.floor(Math.random() * 1_000_000_000);
    const lesson = await db.lesson.create({ data: { skillId: skill.id, order, title: "Throwaway" } });
    try {
      const sourceKey = `lesson:${lesson.id}:2000-01-01`;
      await db.gemTransaction.create({
        data: { userId, amount: 5, reason: "LESSON", sourceKey, day: "2000-01-01", balanceAfter: 5 },
      });
      await db.user.update({ where: { id: userId }, data: { gems: 5 } });

      await db.lesson.delete({ where: { id: lesson.id } });

      expect(await db.gemTransaction.count({ where: { userId, sourceKey } })).toBe(1);
      await expectLedgerConsistent(userId);
    } finally {
      await db.lesson.deleteMany({ where: { id: lesson.id } });
    }
  });

  it("grantGems keeps the ledger consistent", async () => {
    await grantGems(userId, 5);
    await grantGems(userId, 10);
    await expectLedgerConsistent(userId);
  });
});

describe("lapsed-streaks data migration", () => {
  /** The migration's SQL without comments, scoped to one learner so parallel test files are unaffected. */
  const migrationFor = (id: string) =>
    readFileSync("prisma/migrations/20261226140000_rewards_lapsed_streaks/migration.sql", "utf8")
      .split("\n")
      .filter((line) => !line.startsWith("--"))
      .join("\n")
      .replace(/;\s*$/, ` AND id = '${id}';`);

  const learner = async (lastStreakDay: string) => {
    const user = await db.user.update({
      where: { id: userId },
      data: { currentStreak: 12, longestStreak: 12, lastStreakDay, timezone: "UTC" },
    });
    await db.$executeRawUnsafe(migrationFor(user.id));
    return db.user.findUniqueOrThrow({ where: { id: user.id } });
  };

  it("a learner lapsed for weeks gets no 'ended' notice after settlement", async () => {
    const now = new Date();
    const lapsed = await learner(addDays(dayKey(now, "UTC"), -21));
    expect(lapsed).toMatchObject({ currentStreak: 0, longestStreak: 12 });
    const settled = (await settleStreakFreezes(lapsed, now)) ?? lapsed;
    expect((await getLearnerStats(settled, now)).streakNotice).toBeNull();
  });

  it("leaves a streak that is still alive alone", async () => {
    const now = new Date();
    for (const back of [0, 1, 2]) {
      const user = await learner(addDays(dayKey(now, "UTC"), -back));
      expect(user.currentStreak).toBe(12);
    }
  });
});
