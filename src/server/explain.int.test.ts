/**
 * Integration tests for "Explain my answer" (`explainAnswer`): it explains only an answer this learner
 * has had graded in a lesson or practice attempt, never a test answer, meters requests, and caches
 * Claude-written text per exercise and normalised answer.
 */
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { db } from "@/lib/db";
import { parseExercise, type ExerciseType, type ParsedExercise } from "@/lib/content/schema";
import { explainClaudeDailyMax } from "@/lib/env";
import { RATE_LIMITS, explainClaudeAllKey, explainClaudeKey, explainKey } from "@/lib/rate-limit";
import type { ExplanationWriter } from "@/lib/explain/claude";
import { correctAnswer, wrongAnswer } from "@/test/answers";
import type { User } from "@/generated/prisma/client";
import { deleteAccount } from "./account";
import { ExplainError, explainAnswer } from "./explain";
import { EXPLANATION_TTL_DAYS, purgeStaleExplanations } from "./explanation-cache";
import { buildExport } from "./export";
import { maybePurge, resetPurgeThrottle } from "./rate-limit-db";
import { startAttempt, submitAnswer } from "./lessons";

let n = 0;
async function learner(): Promise<User> {
  return db.user.create({
    data: { email: `explain${Date.now()}-${n++}@test.local`, name: "Explain Learner", passwordHash: "x" },
  });
}

/**
 * The first lesson of the course and its first exercise that isn't match pairs or speaking (or, with
 * `type`, its first exercise of that type).
 */
async function firstExercise(type?: ExerciseType): Promise<{ lessonId: string; id: string; ex: ParsedExercise }> {
  const lesson = await db.lesson.findFirstOrThrow({
    where: { exercises: { some: { status: "APPROVED", ...(type ? { type } : {}) } } },
    orderBy: [{ skill: { unit: { order: "asc" } } }, { skill: { order: "asc" } }, { order: "asc" }],
  });
  const rows = await db.exercise.findMany({
    where: { lessonId: lesson.id, status: "APPROVED", type: type ?? { notIn: ["match_pairs", "speak"] } },
    orderBy: { order: "asc" },
  });
  const row = rows[0];
  return { lessonId: lesson.id, id: row.id, ex: parseExercise(row.type as ExerciseType, row.payload) };
}

/** Start the first lesson for `user` and answer its exercise, keyed by `requestId`. */
async function answered(user: User, answer: "wrong" | "right", requestId = `req-${n++}`) {
  const { lessonId, id, ex } = await firstExercise();
  const { attemptId } = await startAttempt(user, lessonId);
  await submitAnswer(
    user.id,
    attemptId,
    id,
    answer === "wrong" ? wrongAnswer(ex) : correctAnswer(ex),
    undefined,
    requestId,
  );
  return { attemptId, exerciseId: id, requestId };
}

/** A writer that records its calls and answers with fixed text (or fails). */
function fakeWriter(behaviour: "ok" | "fail" = "ok") {
  const write = vi.fn(async () => {
    if (behaviour === "fail") throw new Error("Claude is down");
    return "Claude says: look at the marker.";
  });
  const writer: ExplanationWriter = { model: "fake-model", write };
  return { writer, write };
}

let user: User;
beforeEach(async () => {
  user = await learner();
  await db.answerExplanation.deleteMany({});
});

afterAll(async () => {
  await db.$disconnect();
});

describe("explainAnswer", () => {
  it("explains a graded wrong answer from what was stored, with the rules when no writer is set", async () => {
    const req = await answered(user, "wrong");
    const e = await explainAnswer(user.id, req, { writer: null });
    expect(e.verdict).toBe("wrong");
    expect(e.source).toBe("rules");
    expect(e.summary.length).toBeGreaterThan(0);
  });

  it("explains a right answer too", async () => {
    const e = await explainAnswer(user.id, await answered(user, "right"), { writer: null });
    expect(e.verdict).toBe("correct");
  });

  it("refuses before the exercise is answered: an attempt with no graded answer for that request", async () => {
    const { lessonId, id } = await firstExercise();
    const { attemptId } = await startAttempt(user, lessonId);
    await expect(
      explainAnswer(user.id, { attemptId, exerciseId: id, requestId: "never-sent" }, { writer: null }),
    ).rejects.toMatchObject({ code: "not_found" });
  });

  it("refuses another learner's answer, and a request id used for a different exercise", async () => {
    const req = await answered(user, "wrong");
    const other = await learner();
    await expect(explainAnswer(other.id, req, { writer: null })).rejects.toBeInstanceOf(ExplainError);
    await expect(
      explainAnswer(user.id, { ...req, exerciseId: `${req.exerciseId}-other` }, { writer: null }),
    ).rejects.toMatchObject({ code: "not_found" });
  });

  it("refuses an answer in a test attempt, which says nothing about right or wrong", async () => {
    const { id, ex } = await firstExercise();
    const attempt = await db.lessonAttempt.create({ data: { userId: user.id, kind: "PLACEMENT", exerciseIds: [id] } });
    await db.attemptAnswer.create({
      data: {
        attemptId: attempt.id,
        exerciseId: id,
        correct: false,
        answer: wrongAnswer(ex) as object,
        requestId: "t1",
      },
    });
    await expect(
      explainAnswer(user.id, { attemptId: attempt.id, exerciseId: id, requestId: "t1" }, { writer: null }),
    ).rejects.toMatchObject({ code: "not_found" });
  });

  it("is rate-limited per learner", async () => {
    const req = await answered(user, "wrong");
    await db.rateLimitBucket.create({
      data: { key: explainKey(user.id), count: RATE_LIMITS.explain.limit, windowStart: new Date() },
    });
    await expect(explainAnswer(user.id, req, { writer: null })).rejects.toMatchObject({ code: "rate_limited" });
  });

  it("caches Claude's text per exercise and normalised answer, across learners", async () => {
    const { writer, write } = fakeWriter();
    const first = await explainAnswer(user.id, await answered(user, "wrong"), { writer });
    expect(first).toMatchObject({ source: "claude", summary: "Claude says: look at the marker.", details: [] });
    const other = await learner();
    const again = await explainAnswer(other.id, await answered(other, "wrong"), { writer });
    expect(again.summary).toBe(first.summary);
    expect(write).toHaveBeenCalledTimes(1);
  });

  it("shares one cached text between spellings of the same answer (capitals, punctuation)", async () => {
    const { lessonId, id } = await firstExercise("type_translation");
    const { writer, write } = fakeWriter();
    const texts: string[] = [];
    for (const [who, text] of [
      [user, "Mali Ako."],
      [await learner(), "mali ako"],
    ] as const) {
      const { attemptId } = await startAttempt(who, lessonId);
      const requestId = `req-${n++}`;
      await submitAnswer(who.id, attemptId, id, { text }, undefined, requestId);
      texts.push((await explainAnswer(who.id, { attemptId, exerciseId: id, requestId }, { writer })).summary);
    }
    expect(texts).toEqual(["Claude says: look at the marker.", "Claude says: look at the marker."]);
    expect(write).toHaveBeenCalledTimes(1);
  });

  it("stays neutral when the exercise changed after grading and no longer agrees with the stored verdict", async () => {
    const req = await answered(user, "wrong");
    // As if the content was edited so the stored (wrong) answer would now be accepted.
    await db.attemptAnswer.updateMany({
      where: { attemptId: req.attemptId, requestId: req.requestId },
      data: { correct: true },
    });
    const { writer, write } = fakeWriter();
    const e = await explainAnswer(user.id, req, { writer });
    expect(e).toMatchObject({ verdict: "correct", source: "rules", details: [] });
    expect(e.summary).toMatch(/changed since you answered/);
    expect(write).not.toHaveBeenCalled();
  });

  it("falls back to the rules when Claude fails or the learner's Claude budget is spent", async () => {
    const failing = fakeWriter("fail");
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    const e = await explainAnswer(user.id, await answered(user, "right"), { writer: failing.writer });
    expect(e.source).toBe("rules");
    expect(logged).toHaveBeenCalledOnce();
    logged.mockRestore();

    const spent = await learner();
    await db.rateLimitBucket.create({
      data: { key: explainClaudeKey(spent.id), count: RATE_LIMITS.explainClaude.limit, windowStart: new Date() },
    });
    const { writer, write } = fakeWriter();
    await db.answerExplanation.deleteMany({});
    const ruled = await explainAnswer(spent.id, await answered(spent, "right"), { writer });
    expect(ruled.source).toBe("rules");
    expect(write).not.toHaveBeenCalled();
  });

  it("falls back to the rules once the app-wide daily Claude budget (EXPLAIN_CLAUDE_DAILY_MAX) is spent", async () => {
    expect(explainClaudeDailyMax()).toBe(500); // the default, unset in tests
    await db.rateLimitBucket.upsert({
      where: { key: explainClaudeAllKey },
      create: { key: explainClaudeAllKey, count: explainClaudeDailyMax(), windowStart: new Date() },
      update: { count: explainClaudeDailyMax(), windowStart: new Date() },
    });
    try {
      const { writer, write } = fakeWriter();
      const e = await explainAnswer(user.id, await answered(user, "right"), { writer });
      expect(e.source).toBe("rules");
      expect(write).not.toHaveBeenCalled();
    } finally {
      await db.rateLimitBucket.deleteMany({ where: { key: explainClaudeAllKey } });
    }
  });

  it("lists a learner's cached explanations in their data export, and deletes them with the account", async () => {
    const { writer } = fakeWriter();
    const req = await answered(user, "wrong");
    await explainAnswer(user.id, req, { writer });
    const exported = await buildExport(user.id);
    expect(exported.answerExplanations).toHaveLength(1);
    expect(exported.answerExplanations[0]).toMatchObject({ text: "Claude says: look at the marker." });
    expect(await db.answerExplanation.count({ where: { exerciseId: req.exerciseId } })).toBe(1);
    await deleteAccount(user);
    // The row itself is gone (cascade), not just unreachable through the deleted user.
    expect(await db.answerExplanation.count({ where: { exerciseId: req.exerciseId } })).toBe(0);
  });

  it("purges cached explanations written more than EXPLANATION_TTL_DAYS ago, also from the rate-limit purge", async () => {
    const { writer } = fakeWriter();
    await explainAnswer(user.id, await answered(user, "wrong"), { writer });
    const other = await learner();
    await explainAnswer(other.id, await answered(other, "right"), { writer });
    const old = new Date(Date.now() - (EXPLANATION_TTL_DAYS + 1) * 24 * 3600 * 1000);
    await db.answerExplanation.updateMany({ where: { userId: user.id }, data: { updatedAt: old } });
    expect(await purgeStaleExplanations()).toBe(1);
    expect(await db.answerExplanation.count({ where: { userId: other.id } })).toBe(1);

    await db.answerExplanation.updateMany({ where: { userId: other.id }, data: { updatedAt: old } });
    resetPurgeThrottle();
    await maybePurge(Date.now(), new Date());
    expect(await db.answerExplanation.count({ where: { userId: other.id } })).toBe(0);
  });

  it("with a daily max of 0, answers with the rules without touching the Claude buckets", async () => {
    const { writer, write } = fakeWriter();
    const e = await explainAnswer(user.id, await answered(user, "wrong"), { writer, dailyMax: 0 });
    expect(e.source).toBe("rules");
    expect(write).not.toHaveBeenCalled();
    expect(await db.rateLimitBucket.count({ where: { key: explainClaudeKey(user.id) } })).toBe(0);
  });
});
