/**
 * Integration tests for deleting an account: no row naming the learner survives, other learners' rows do,
 * reports about someone else stay with the reporter nulled, and shared content keeps its rows.
 */
import { beforeAll, describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import { DEMO_ACCOUNT } from "@/lib/demo";
import { forgotEmailKey, loginEmailKey, remindersKey } from "@/lib/rate-limit";
import { deleteAccount } from "./account";

let n = 0;
const uniq = () => `${Date.now()}-${n++}`;

async function newUser(label: string) {
  return db.user.create({
    data: {
      email: `${label}-${uniq()}@test.local`,
      name: label,
      passwordHash: "x",
      username: `${label}_${uniq()}`.replace(/-/g, "_").slice(0, 20),
    },
  });
}

let lessonId: string;
let exerciseId: string;
let patternId: string;
let unitId: string;

beforeAll(async () => {
  const lesson = await db.lesson.findFirstOrThrow({
    where: { exercises: { some: {} } },
    include: { exercises: { take: 1 } },
  });
  lessonId = lesson.id;
  exerciseId = lesson.exercises[0].id;
  unitId = (await db.unit.findFirstOrThrow()).id;
  patternId = (await db.grammarPattern.findFirstOrThrow()).id;
});

/** One row in every table that references the learner. */
async function populate(userId: string, email: string, other: string) {
  const attempt = await db.lessonAttempt.create({ data: { userId, lessonId, exerciseIds: [exerciseId] } });
  await db.attemptAnswer.create({ data: { attemptId: attempt.id, exerciseId, correct: true, answer: { a: 1 } } });
  await db.lessonProgress.create({ data: { userId, lessonId } });
  await db.unitCrown.create({ data: { userId, unitId } });
  await db.xpEvent.create({ data: { userId, amount: 10, reason: "lesson" } });
  await db.dailyActivity.create({ data: { userId, day: "2026-12-01", xp: 10 } });
  await db.patternProgress.create({ data: { userId, patternId } });
  await db.cardFlag.create({ data: { userId, patternId, note: "n" } });
  await db.gemTransaction.create({
    data: { userId, amount: 5, reason: "LESSON", sourceKey: `k${uniq()}`, day: "2026-12-01", balanceAfter: 5 },
  });
  await db.streakFreezeUse.create({ data: { userId, day: "2026-12-02" } });
  await db.achievementUnlock.create({ data: { userId, achievementKey: "first", tier: 1 } });
  await db.xpBoostGrant.create({ data: { userId, sourceKey: "q:1", minutes: 15 } });
  await db.challengeRound.create({ data: { userId, startedAt: new Date(), durationMs: 60_000 } });
  const cohort = await db.leagueCohort.create({ data: { week: "2026-W52", tier: 0, size: 2 } });
  await db.leagueMembership.create({ data: { userId, week: "2026-W52", tier: 0, cohortId: cohort.id } });
  await db.leagueResult.create({
    data: {
      userId,
      week: "2026-W51",
      cohortId: cohort.id,
      fromTier: 0,
      toTier: 1,
      rank: 1,
      cohortSize: 2,
      xp: 5,
      outcome: "promoted",
    },
  });
  await db.follow.create({ data: { followerId: userId, followeeId: other } });
  await db.follow.create({ data: { followerId: other, followeeId: userId } });
  await db.profileReport.create({ data: { reporterId: userId, reportedId: other, reason: "spam" } });
  await db.profileReport.create({ data: { reporterId: other, reportedId: userId, reason: "spam" } });
  await db.exercise.update({ where: { id: exerciseId }, data: { reviewedById: userId } });
  await db.pushSubscription.create({
    data: { userId, endpoint: `https://fcm.googleapis.com/fcm/send/${uniq()}`, p256dh: "p", auth: "a" },
  });
  const version = await db.storyVersion.findFirstOrThrow({ where: { status: "APPROVED" } });
  const read = await db.storyAttempt.create({ data: { userId, versionId: version.id, status: "COMPLETED" } });
  await db.storyAnswer.create({ data: { attemptId: read.id, step: 3, answer: { choice: "x" }, correct: false } });
  await db.storyProgress.create({
    data: {
      userId,
      storyId: version.storyId,
      firstCompletedAt: new Date(),
      lastCompletedAt: new Date(),
      bestCorrect: 1,
      bestTotal: 5,
      xpAwarded: 15,
    },
  });
  await db.rateLimitBucket.createMany({
    data: [
      loginEmailKey(email),
      forgotEmailKey(email),
      `generate:user:${userId}`,
      `challenge:start:${userId}`,
      `username:user:${userId}`,
      `testout:${userId}:some-unit`,
      `placement:${userId}`,
      remindersKey(userId),
      `login:email:someone-else-${userId}@test.local`,
    ].map((key) => ({ key, count: 1, windowStart: new Date() })),
  });
  await db.accountToken.create({
    data: { id: `tok-${uniq()}`, userId, kind: "EMAIL_VERIFY", verifierHash: "h", email, expiresAt: new Date() },
  });
  return cohort.id;
}

describe("deleteAccount", () => {
  it("removes every row that names the learner and keeps everyone else's", async () => {
    const [me, other] = [await newUser("del"), await newUser("keep")];
    const cohortId = await populate(me.id, me.email, other.id);

    await deleteAccount(me);

    expect(await db.user.findUnique({ where: { id: me.id } })).toBeNull();
    const byUser = { where: { userId: me.id } };
    const counts = await Promise.all([
      db.lessonAttempt.count(byUser),
      db.lessonProgress.count(byUser),
      db.xpEvent.count(byUser),
      db.unitCrown.count(byUser),
      db.dailyActivity.count(byUser),
      db.patternProgress.count(byUser),
      db.cardFlag.count(byUser),
      db.gemTransaction.count(byUser),
      db.streakFreezeUse.count(byUser),
      db.achievementUnlock.count(byUser),
      db.xpBoostGrant.count(byUser),
      db.challengeRound.count(byUser),
      db.leagueMembership.count(byUser),
      db.leagueResult.count(byUser),
      db.pushSubscription.count(byUser),
      db.accountToken.count(byUser),
      db.storyAttempt.count(byUser),
      db.storyProgress.count(byUser),
      db.follow.count({ where: { OR: [{ followerId: me.id }, { followeeId: me.id }] } }),
      db.profileReport.count({ where: { reportedId: me.id } }),
      db.rateLimitBucket.count({
        where: {
          OR: [{ key: loginEmailKey(me.email) }, { key: forgotEmailKey(me.email) }, { key: { endsWith: `:${me.id}` } }],
        },
      }),
    ]);
    expect(counts).toEqual(counts.map(() => 0));
    // Answers hang off the attempt, which cascaded.
    expect(await db.attemptAnswer.count({ where: { attempt: { userId: me.id } } })).toBe(0);
    expect(await db.storyAnswer.count({ where: { attempt: { userId: me.id } } })).toBe(0);
    // The stories themselves are course content and stay.
    expect(await db.storyVersion.count({ where: { status: "APPROVED" } })).toBeGreaterThan(0);

    // The report I sent about someone else stays, without my id; the reviewed exercise stays, unattributed.
    const kept = await db.profileReport.findMany({ where: { reportedId: other.id } });
    expect(kept).toHaveLength(1);
    expect(kept[0].reporterId).toBeNull();
    expect((await db.exercise.findUniqueOrThrow({ where: { id: exerciseId } })).reviewedById).toBeNull();
    // Another learner's rate-limit row is untouched, and the open cohort lost one seat.
    expect(await db.rateLimitBucket.count({ where: { key: `login:email:someone-else-${me.id}@test.local` } })).toBe(1);
    expect((await db.leagueCohort.findUniqueOrThrow({ where: { id: cohortId } })).size).toBe(1);
    expect(await db.user.findUnique({ where: { id: other.id } })).not.toBeNull();
    // The cohort is for a real week: remove it so league tests that count open cohorts don't see it.
    await db.leagueCohort.delete({ where: { id: cohortId } });
  });

  it("refuses the shared demo account", async () => {
    const demo = await db.user.upsert({
      where: { email: DEMO_ACCOUNT.email },
      update: {},
      create: { email: DEMO_ACCOUNT.email, name: "Demo", passwordHash: "x" },
    });
    await expect(deleteAccount(demo)).rejects.toThrow(/demo/i);
    expect(await db.user.findUnique({ where: { id: demo.id } })).not.toBeNull();
  });

  it("is safe to run twice", async () => {
    const me = await newUser("twice");
    await deleteAccount(me);
    await expect(deleteAccount(me)).resolves.toBeUndefined();
  });
});
