import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import type { User } from "@/generated/prisma/client";
import { exerciseMentions, payloadStrings } from "@/lib/game/words";
import { startPractice } from "./lessons";
import { listWords } from "./words";

const NOW = new Date("2026-06-30T12:00:00Z");
let user: User;
let n = 0;

beforeEach(async () => {
  user = await db.user.create({
    data: { email: `words${Date.now()}-${n++}@test.local`, name: "Word Learner", passwordHash: "x" },
  });
});

afterAll(async () => {
  await db.$disconnect();
});

/** The course's first lesson, its skill's words and the approved exercises of that lesson. */
async function firstLesson() {
  const lesson = await db.lesson.findFirstOrThrow({
    orderBy: [{ skill: { unit: { order: "asc" } } }, { skill: { order: "asc" } }, { order: "asc" }],
    include: { skill: { include: { words: true } }, exercises: { where: { status: "APPROVED" } } },
  });
  return lesson;
}

const finish = (lessonId: string, firstCompletedAt = NOW) =>
  db.lessonProgress.create({ data: { userId: user.id, lessonId, firstCompletedAt } });

/** Record one answer to `exerciseId` in a fresh completed attempt. */
async function answer(exerciseId: string, lessonId: string, correct: boolean, at: Date) {
  const attempt = await db.lessonAttempt.create({
    data: { userId: user.id, kind: "LESSON", lessonId, exerciseIds: [exerciseId], status: "COMPLETED" },
  });
  await db.attemptAnswer.create({ data: { attemptId: attempt.id, exerciseId, correct, answer: {}, createdAt: at } });
}

/** An exercise of the lesson that mentions `tagalog`. */
function mentioning(lesson: Awaited<ReturnType<typeof firstLesson>>, tagalog: string) {
  return lesson.exercises.find((e) => exerciseMentions(tagalog, payloadStrings(e.payload)));
}

describe("listWords", () => {
  it("is empty until a lesson is finished", async () => {
    expect(await listWords(user.id, NOW)).toEqual([]);
  });

  it("lists the words of finished skills as new, with when they were learned", async () => {
    const lesson = await firstLesson();
    await finish(lesson.id, new Date("2026-06-01T00:00:00Z"));
    const words = await listWords(user.id, NOW);
    expect(words.map((w) => w.tagalog).sort()).toEqual(lesson.skill.words.map((w) => w.tagalog).sort());
    expect(words.every((w) => w.label === "new" && w.skillSlug === lesson.skill.slug)).toBe(true);
    expect(words[0]?.learnedAt).toEqual(new Date("2026-06-01T00:00:00Z"));
  });

  it("derives strength from the answers to exercises that mention a word", async () => {
    const lesson = await firstLesson();
    await finish(lesson.id);
    const target = lesson.skill.words.find((w) => mentioning(lesson, w.tagalog));
    if (!target) throw new Error("seed has no word with an exercise in its first lesson");
    const ex = mentioning(lesson, target.tagalog)!;
    await answer(ex.id, lesson.id, false, new Date(NOW.getTime() - 3_600_000));
    const words = await listWords(user.id, NOW);
    expect(words.find((w) => w.tagalog === target.tagalog)).toMatchObject({ label: "weak", attempts: 1 });
  });

  it("does not leak other learners' answers", async () => {
    const lesson = await firstLesson();
    await finish(lesson.id);
    const other = await db.user.create({
      data: { email: `other${Date.now()}@test.local`, name: "O", passwordHash: "x" },
    });
    const word = lesson.skill.words.find((w) => mentioning(lesson, w.tagalog))!;
    const attempt = await db.lessonAttempt.create({
      data: { userId: other.id, kind: "LESSON", lessonId: lesson.id, exerciseIds: [], status: "COMPLETED" },
    });
    await db.attemptAnswer.create({
      data: { attemptId: attempt.id, exerciseId: mentioning(lesson, word.tagalog)!.id, correct: false, answer: {} },
    });
    expect((await listWords(user.id, NOW)).every((w) => w.label === "new")).toBe(true);
  });
});

describe("weak-word practice", () => {
  it("serves exercises that mention the weak words, tagged as weakWords", async () => {
    const lesson = await firstLesson();
    await finish(lesson.id);
    const target = lesson.skill.words.find((w) => mentioning(lesson, w.tagalog))!;
    const ex = mentioning(lesson, target.tagalog)!;
    await answer(ex.id, lesson.id, false, new Date(NOW.getTime() - 3_600_000));

    const { attemptId, exercises } = await startPractice(user, { weakWords: true }, NOW);
    expect(exercises.length).toBeGreaterThan(0);
    expect(exercises.length).toBeLessThanOrEqual(10);
    const served = new Set(exercises.map((e) => e.id));
    const weakTagalog = (await listWords(user.id, NOW)).filter((w) => w.label === "weak").map((w) => w.tagalog);
    for (const id of served) {
      const row = lesson.exercises.find((e) => e.id === id)!;
      expect(weakTagalog.some((t) => exerciseMentions(t, payloadStrings(row.payload)))).toBe(true);
    }
    expect(await db.lessonAttempt.findUniqueOrThrow({ where: { id: attemptId } })).toMatchObject({
      kind: "PRACTICE",
      weakWords: true,
    });
  });

  it("says so when nothing is weak yet", async () => {
    const lesson = await firstLesson();
    await finish(lesson.id);
    await expect(startPractice(user, { weakWords: true }, NOW)).rejects.toMatchObject({ code: "not_found" });
  });
});
