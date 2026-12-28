/**
 * Integration tests for daily quests: progress is derived from completed attempts, XP events and
 * correct answers in the learner's own timezone, and claims pay once through the gem ledger.
 * Every test passes an explicit `now`, so none depends on the wall clock around midnight.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import type { User } from "@/generated/prisma/client";
import { dailyQuests, QUEST_GEMS, QUEST_POOL, type QuestKey } from "@/lib/game/quests";
import { dayKey } from "@/lib/game/streak";
import { unlockAllAchievementsSilently } from "@/test/achievements";
import { expectLedgerConsistent } from "@/test/ledger";
import { completeAttempt } from "./lessons";
import { claimQuest, getDailyQuests, getDayActivity } from "./quests";
import { RewardsError } from "./rewards-error";

const TZ = "Asia/Manila"; // UTC+8, no DST
/** 18:00 on 2026-06-15 in Manila. Local midnight was 16:00Z on the 14th. */
const NOW = new Date("2026-06-15T10:00:00Z");
const TODAY = dayKey(NOW, TZ);
const EARLIER_TODAY = new Date("2026-06-15T02:00:00Z");
const JUST_AFTER_MIDNIGHT = new Date("2026-06-14T16:30:00Z"); // 00:30 on the 15th locally, still the 14th in UTC
const JUST_BEFORE_MIDNIGHT = new Date("2026-06-14T15:30:00Z"); // 23:30 on the 14th locally

let lessonId: string;
let listenIds: string[];
let grammarIds: string[];
let plainId: string;
let patternId: string;
let n = 0;
let user: User;

/** A user whose quests today include `key` (user ids are free to choose, so search for one). */
async function userWithQuest(key: QuestKey): Promise<User> {
  for (let i = 0; i < 500; i++) {
    const id = `quest-${Date.now()}-${n++}-${i}`;
    if (dailyQuests(id, TODAY).some((q) => q.key === key)) {
      return db.user.create({
        data: { id, email: `${id}@test.local`, name: "Quest Learner", passwordHash: "x", timezone: TZ },
      });
    }
  }
  throw new Error(`no user id draws ${key}`);
}

const attempt = (
  userId: string,
  data: { status?: "COMPLETED" | "FAILED"; kind?: "LESSON" | "PRACTICE"; mistakes?: number; at: Date },
) =>
  db.lessonAttempt.create({
    data: {
      userId,
      kind: data.kind ?? "LESSON",
      lessonId: data.kind === "PRACTICE" ? null : lessonId,
      status: data.status ?? "COMPLETED",
      mistakes: data.mistakes ?? 0,
      startedAt: data.at,
      completedAt: data.at,
    },
  });

const answer = (attemptId: string, exerciseId: string, correct: boolean, at: Date) =>
  db.attemptAnswer.create({ data: { attemptId, exerciseId, correct, answer: {}, createdAt: at } });

beforeAll(async () => {
  const skill = await db.skill.findFirstOrThrow();
  const lesson = await db.lesson.create({
    data: { skillId: skill.id, order: 9000 + Math.floor(Math.random() * 90_000), title: "Quest fixture" },
  });
  lessonId = lesson.id;
  const make = async (type: "listen_select" | "select_translation", order: number) =>
    (await db.exercise.create({ data: { lessonId, order, type, payload: {}, status: "DRAFT", source: "HUMAN" } })).id;
  listenIds = [await make("listen_select", 1), await make("listen_select", 2)];
  grammarIds = [await make("select_translation", 3), await make("select_translation", 4)];
  plainId = await make("select_translation", 5);
  const pattern = await db.grammarPattern.create({
    data: {
      courseId: (await db.course.findFirstOrThrow()).id,
      slug: `t-quests-${Date.now()}`,
      order: 9000,
      title: "Quest pattern",
      lessonId,
      card: { rule: "r", examples: [], notes: [], mistakes: [] },
    },
  });
  patternId = pattern.id;
  await db.exercisePattern.createMany({ data: grammarIds.map((exerciseId) => ({ exerciseId, patternId })) });
});

afterAll(async () => {
  await db.grammarPattern.delete({ where: { id: patternId } });
  await db.lesson.delete({ where: { id: lessonId } });
  await db.$disconnect();
});

beforeEach(async () => {
  user = await userWithQuest("finish_session");
  // These tests assert exact gem totals; achievements have their own tests.
  await unlockAllAchievementsSilently(user.id);
});

describe("quest progress", () => {
  it("progress comes from completed attempts, XP and answers", async () => {
    const a = await attempt(user.id, { at: EARLIER_TODAY });
    await attempt(user.id, { at: EARLIER_TODAY, kind: "PRACTICE", mistakes: 2 });
    await attempt(user.id, { at: EARLIER_TODAY, mistakes: 1 });
    await db.xpEvent.create({ data: { userId: user.id, amount: 20, reason: "lesson", createdAt: EARLIER_TODAY } });
    await answer(a.id, listenIds[0]!, true, EARLIER_TODAY);
    await answer(a.id, grammarIds[0]!, true, EARLIER_TODAY);
    await answer(a.id, plainId, true, EARLIER_TODAY); // neither listening nor grammar
    // a retried exercise in one attempt counts once
    await answer(a.id, listenIds[0]!, true, EARLIER_TODAY);

    expect(await getDayActivity(db, user, NOW)).toEqual({
      sessions: 3,
      lessons: 2,
      perfectLessons: 1,
      xp: 20,
      listeningCorrect: 1,
      grammarCorrect: 1,
    });
  });

  it("a failed attempt's correct answers count toward listening and grammar", async () => {
    const failed = await attempt(user.id, { status: "FAILED", at: EARLIER_TODAY });
    await answer(failed.id, listenIds[0]!, true, EARLIER_TODAY);
    await answer(failed.id, grammarIds[0]!, true, EARLIER_TODAY);
    expect(await getDayActivity(db, user, NOW)).toMatchObject({ sessions: 0, listeningCorrect: 1, grammarCorrect: 1 });
  });

  it("an incorrect answer does not count toward listening or grammar", async () => {
    const a = await attempt(user.id, { at: EARLIER_TODAY });
    await answer(a.id, listenIds[0]!, false, EARLIER_TODAY);
    await answer(a.id, grammarIds[0]!, false, EARLIER_TODAY);
    expect(await getDayActivity(db, user, NOW)).toMatchObject({ listeningCorrect: 0, grammarCorrect: 0 });
  });

  it("another learner's answers do not count", async () => {
    const other = await userWithQuest("earn_xp_15");
    const theirs = await attempt(other.id, { at: EARLIER_TODAY });
    await answer(theirs.id, listenIds[0]!, true, EARLIER_TODAY);
    await db.xpEvent.create({ data: { userId: other.id, amount: 50, reason: "lesson", createdAt: EARLIER_TODAY } });
    expect(await getDayActivity(db, user, NOW)).toEqual({
      sessions: 0,
      lessons: 0,
      perfectLessons: 0,
      xp: 0,
      listeningCorrect: 0,
      grammarCorrect: 0,
    });
  });

  it("activity from yesterday in the learner's timezone does not count", async () => {
    // Both instants are the 14th in UTC; only the second is the 15th in Manila.
    await attempt(user.id, { at: JUST_BEFORE_MIDNIGHT });
    await db.xpEvent.create({
      data: { userId: user.id, amount: 30, reason: "lesson", createdAt: JUST_BEFORE_MIDNIGHT },
    });
    expect(await getDayActivity(db, user, NOW)).toMatchObject({ sessions: 0, xp: 0 });

    await attempt(user.id, { at: JUST_AFTER_MIDNIGHT });
    await db.xpEvent.create({
      data: { userId: user.id, amount: 10, reason: "lesson", createdAt: JUST_AFTER_MIDNIGHT },
    });
    expect(await getDayActivity(db, user, NOW)).toMatchObject({ sessions: 1, xp: 10 });
  });
});

describe("claiming", () => {
  /** Completes today's `finish_session` quest for `user`. */
  const finishSession = () => attempt(user.id, { at: EARLIER_TODAY });
  const gemsOf = async () => (await db.user.findUniqueOrThrow({ where: { id: user.id } })).gems;
  const refusal = async (promise: Promise<unknown>) => {
    const error = await promise.then(
      () => null,
      (e: unknown) => e,
    );
    expect(error).toBeInstanceOf(RewardsError);
    return (error as RewardsError).code;
  };

  it("claiming an incomplete quest is refused", async () => {
    expect(await refusal(claimQuest(user.id, "finish_session", NOW))).toBe("not_complete");
    expect(await gemsOf()).toBe(0);
    await expectLedgerConsistent(user.id);
  });

  it("claiming a quest from another day is refused", async () => {
    const today = dailyQuests(user.id, TODAY).map((q) => q.key);
    const other = QUEST_POOL.find((q) => !today.includes(q.key))!.key;
    expect(await refusal(claimQuest(user.id, other, NOW))).toBe("not_today");
    expect(await gemsOf()).toBe(0);
    await expectLedgerConsistent(user.id);
  });

  it("claiming pays the tier's gems once", async () => {
    await finishSession();
    expect(await claimQuest(user.id, "finish_session", NOW)).toEqual({
      gems: QUEST_GEMS.easy,
      achievements: [],
      boostMinutes: 0,
    });
    expect(await gemsOf()).toBe(QUEST_GEMS.easy);
    expect(await refusal(claimQuest(user.id, "finish_session", NOW))).toBe("already_claimed");
    expect(await gemsOf()).toBe(QUEST_GEMS.easy);
    await expectLedgerConsistent(user.id);
  });

  it("claiming pays once when two claims race", async () => {
    await finishSession();
    const results = await Promise.allSettled([
      claimQuest(user.id, "finish_session", NOW),
      claimQuest(user.id, "finish_session", NOW),
    ]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const lost = results.find((r) => r.status === "rejected");
    expect((lost as PromiseRejectedResult).reason).toMatchObject({ code: "already_claimed" });
    expect(await gemsOf()).toBe(QUEST_GEMS.easy);
    expect(await db.gemTransaction.count({ where: { userId: user.id, reason: "QUEST" } })).toBe(1);
    await expectLedgerConsistent(user.id);
  });

  it("claimed quests show as claimed", async () => {
    await finishSession();
    const before = await getDailyQuests(user, NOW);
    expect(before).toHaveLength(3);
    expect(before.find((q) => q.key === "finish_session")).toMatchObject({ complete: true, claimed: false });

    await claimQuest(user.id, "finish_session", NOW);
    const after = await getDailyQuests(user, NOW);
    expect(after.find((q) => q.key === "finish_session")).toMatchObject({
      complete: true,
      claimed: true,
      gems: QUEST_GEMS.easy,
      progress: 1,
      target: 1,
    });
    expect(after.filter((q) => q.claimed)).toHaveLength(1);
    await expectLedgerConsistent(user.id);
  });
});

describe("completeAttempt", () => {
  it("reports quests ready to claim", async () => {
    // The fixture lesson has no approved exercises, so an attempt on it completes straight away.
    const started = await db.lessonAttempt.create({
      data: { userId: user.id, kind: "LESSON", lessonId, startedAt: NOW },
    });
    const result = await completeAttempt(user.id, started.id, NOW);

    const fresh = await db.user.findUniqueOrThrow({ where: { id: user.id } });
    const ready = (await getDailyQuests(fresh, NOW)).filter((q) => q.complete && !q.claimed);
    expect(ready.map((q) => q.key)).toContain("finish_session");
    expect(result.questsReady).toBe(ready.length);

    await claimQuest(user.id, "finish_session", NOW);
    expect((await getDailyQuests(fresh, NOW)).filter((q) => q.complete && !q.claimed)).toHaveLength(ready.length - 1);
    await expectLedgerConsistent(user.id);
  });
});
