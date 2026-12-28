/**
 * Words against the shipped seed. The oracles are hand-picked pagbati exercises (lesson 1: kumusta
 * select_translation #1, match_pairs #3, fill_blank #4 "___, Ana." with distractors Hindi and Mabuti,
 * word_bank #5 "oo gutom ako" with distractors ingat/ka/paalam, speak #9 "Hindi ako gutom.";
 * lesson 2: type_translation #9 "ingat"). Pagbati's lesson 1 introduces hindi, kumusta, mabuti, oo and
 * salamat; lesson 2 introduces ingat, magandang gabi, magandang umaga, paalam and po.
 */
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import type { User } from "@/generated/prisma/client";
import { startPractice } from "./lessons";
import { listWords } from "./words";

const NOW = new Date("2026-06-30T12:00:00Z");
const HOUR_AGO = new Date(NOW.getTime() - 3_600_000);
let user: User;
let n = 0;

const newUser = (name: string) =>
  db.user.create({ data: { email: `words${Date.now()}-${n++}@test.local`, name, passwordHash: "x" } });

beforeEach(async () => {
  user = await newUser("Word Learner");
});

afterAll(async () => {
  await db.$disconnect();
});

const lessonOf = (slug: string, order: number) =>
  db.lesson.findFirstOrThrow({ where: { order, skill: { slug } }, include: { exercises: true } });

/** The approved exercise at `order` in a lesson. */
const exercise = (lesson: { exercises: { id: string; order: number; status: string }[] }, order: number) => {
  const e = lesson.exercises.find((x) => x.order === order && x.status === "APPROVED");
  if (!e) throw new Error(`no approved exercise #${order}`);
  return e;
};

const finish = (lessonId: string, firstCompletedAt = NOW, forUser = user) =>
  db.lessonProgress.create({ data: { userId: forUser.id, lessonId, firstCompletedAt } });

/** One answer to `exerciseId` in a fresh completed attempt (several `answers` share the attempt). */
async function answer(exerciseId: string, correct: boolean[], at = HOUR_AGO, forUser = user) {
  const attempt = await db.lessonAttempt.create({
    data: { userId: forUser.id, kind: "PRACTICE", exerciseIds: [exerciseId], status: "COMPLETED" },
  });
  for (const [i, c] of correct.entries()) {
    await db.attemptAnswer.create({
      data: { attemptId: attempt.id, exerciseId, correct: c, answer: {}, createdAt: new Date(at.getTime() + i) },
    });
  }
}

const standing = async (tagalog: string) => (await listWords(user.id, NOW)).find((w) => w.tagalog === tagalog);

describe("which words are learned", () => {
  it("is empty until a lesson is finished", async () => {
    expect(await listWords(user.id, NOW)).toEqual([]);
  });

  it("lists exactly the words lesson 1 introduces, as new, dated by that lesson", async () => {
    await finish((await lessonOf("pagbati", 1)).id, new Date("2026-06-01T00:00:00Z"));
    const words = await listWords(user.id, NOW);
    expect(words.map((w) => w.tagalog).sort()).toEqual(["hindi", "kumusta", "mabuti", "oo", "salamat"]);
    expect(words.every((w) => w.label === "new" && w.skill.slug === "pagbati")).toBe(true);
    expect(words.every((w) => w.learnedAt.getTime() === new Date("2026-06-01T00:00:00Z").getTime())).toBe(true);
  });

  it("adds lesson 2's words when lesson 2 is finished, each dated by its own lesson", async () => {
    await finish((await lessonOf("pagbati", 1)).id, new Date("2026-06-01T00:00:00Z"));
    await finish((await lessonOf("pagbati", 2)).id, new Date("2026-06-10T00:00:00Z"));
    const words = await listWords(user.id, NOW);
    expect(words).toHaveLength(10);
    expect(words.find((w) => w.tagalog === "salamat")?.learnedAt).toEqual(new Date("2026-06-01T00:00:00Z"));
    expect(words.find((w) => w.tagalog === "paalam")?.learnedAt).toEqual(new Date("2026-06-10T00:00:00Z"));
  });

  it("gives a verb its infinitive for the verb sheet", async () => {
    const kain = await db.word.findFirstOrThrow({ where: { tagalog: "kain", skill: { slug: "pagkain" } } });
    await finish((await lessonOf("pagkain", kain.lessonOrder ?? 0)).id);
    expect(await standing("kain")).toMatchObject({ partOfSpeech: "verb", verbForm: "kumain" });
    expect((await standing("kumusta")) ?? null).toBeNull();
  });
});

describe("what an answer credits", () => {
  beforeEach(async () => finish((await lessonOf("pagbati", 1)).id));

  it("credits the word an exercise tests, and no other", async () => {
    await answer(exercise(await lessonOf("pagbati", 1), 1).id, [false]); // select_translation: kumusta
    expect(await standing("kumusta")).toMatchObject({ label: "weak", attempts: 1 });
    expect(await standing("salamat")).toMatchObject({ label: "new", attempts: 0 });
  });

  it("does not credit a word that is only a distractor or a wrong option", async () => {
    // fill_blank "___, Ana.": the answer is Salamat; Hindi and Mabuti are wrong options.
    await answer(exercise(await lessonOf("pagbati", 1), 4).id, [false]);
    expect(await standing("salamat")).toMatchObject({ label: "weak", attempts: 1 });
    expect(await standing("hindi")).toMatchObject({ label: "new", attempts: 0 });
    expect(await standing("mabuti")).toMatchObject({ label: "new", attempts: 0 });
  });

  it("counts only the first answer to an exercise within an attempt", async () => {
    const ex = exercise(await lessonOf("pagbati", 1), 1).id;
    await answer(ex, [false, true, true]);
    expect(await standing("kumusta")).toMatchObject({ label: "weak", attempts: 1 });
    await answer(ex, [true], new Date(HOUR_AGO.getTime() + 60_000)); // a second attempt is new evidence
    expect(await standing("kumusta")).toMatchObject({ attempts: 2 });
  });

  it("ignores speaking exercises", async () => {
    await answer(exercise(await lessonOf("pagbati", 1), 9).id, [false]); // speak "Hindi ako gutom."
    expect(await standing("hindi")).toMatchObject({ label: "new", attempts: 0 });
  });

  it("ignores unapproved exercises", async () => {
    const lesson = await lessonOf("pagbati", 1);
    const draft = await db.exercise.create({
      data: {
        lessonId: lesson.id,
        order: 900,
        type: "type_translation",
        payload: { prompt: "mabuti", promptLang: "tl", answers: ["good"] },
        status: "DRAFT",
        source: "HUMAN",
      },
    });
    try {
      await answer(draft.id, [false]);
      expect(await standing("mabuti")).toMatchObject({ label: "new", attempts: 0 });
    } finally {
      await db.exercise.delete({ where: { id: draft.id } });
    }
  });

  it("ignores exercises of an earlier lesson than the one that introduces the word", async () => {
    // Lesson 1 gets an exercise about "ingat", a lesson 2 word: it cannot be testing it yet.
    const lesson1 = await lessonOf("pagbati", 1);
    const early = await db.exercise.create({
      data: {
        lessonId: lesson1.id,
        order: 901,
        type: "type_translation",
        payload: { prompt: "ingat", promptLang: "tl", answers: ["take care"] },
        status: "APPROVED",
        source: "HUMAN",
      },
    });
    try {
      const lesson2 = await lessonOf("pagbati", 2);
      await finish(lesson2.id);
      await answer(early.id, [false]);
      expect(await standing("ingat")).toMatchObject({ label: "new", attempts: 0 });
      await answer(exercise(lesson2, 9).id, [false]); // lesson 2's own type_translation "ingat"
      expect(await standing("ingat")).toMatchObject({ label: "weak", attempts: 1 });
    } finally {
      await db.exercise.delete({ where: { id: early.id } });
    }
  });

  it("ignores exercises of another skill that mention the word", async () => {
    const other = await db.lesson.findFirstOrThrow({ where: { order: 1, skill: { slug: "pagkain" } } });
    const foreign = await db.exercise.create({
      data: {
        lessonId: other.id,
        order: 902,
        type: "type_translation",
        payload: { prompt: "kumusta", promptLang: "tl", answers: ["how are you"] },
        status: "APPROVED",
        source: "HUMAN",
      },
    });
    try {
      await finish(other.id);
      await answer(foreign.id, [false]);
      expect(await standing("kumusta")).toMatchObject({ label: "new", attempts: 0 });
    } finally {
      await db.exercise.delete({ where: { id: foreign.id } });
    }
  });

  it("never uses another learner's answers", async () => {
    const other = await newUser("Other");
    const ex = exercise(await lessonOf("pagbati", 1), 1).id;
    await answer(ex, [false], HOUR_AGO, other); // inside the window: only the userId filter hides it
    expect(await standing("kumusta")).toMatchObject({ label: "new", attempts: 0 });
    await answer(ex, [false]); // control: the same answer from this learner counts
    expect(await standing("kumusta")).toMatchObject({ label: "weak", attempts: 1 });
  });
});

describe("weak-word practice", () => {
  beforeEach(async () => finish((await lessonOf("pagbati", 1)).id));

  it("serves exactly the finished exercises that test the weak word, tagged as weakWords", async () => {
    const lesson = await lessonOf("pagbati", 1);
    await answer(exercise(lesson, 1).id, [false]); // kumusta is now weak
    const { attemptId, exercises } = await startPractice(user, { weakWords: true }, NOW);
    // Testing kumusta: select_translation #1, match_pairs #3 and the dialogue #7 "Kumusta ka?".
    expect(exercises.map((e) => e.id).sort()).toEqual(
      [exercise(lesson, 1).id, exercise(lesson, 3).id, exercise(lesson, 7).id].sort(),
    );
    expect(await db.lessonAttempt.findUniqueOrThrow({ where: { id: attemptId } })).toMatchObject({
      kind: "PRACTICE",
      weakWords: true,
    });
  });

  it("says so when nothing is weak yet", async () => {
    await expect(startPractice(user, { weakWords: true }, NOW)).rejects.toMatchObject({ code: "not_found" });
  });
});
