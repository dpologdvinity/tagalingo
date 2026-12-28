import { mkdtempSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import { conjugate } from "@/lib/grammar/morphology";
import { completeAttempt, submitAnswer } from "@/server/lessons";
import { parseCourse } from "./course";
import { deleteSupersededDrafts, loadLiveContent } from "./live-content";
import { importVerbTables } from "./grammar-persist";
import { generateDraftsForEmptyLessons, importApprovedExercises, syncCourseStructure } from "./persist";
import { releasedExerciseIds, releasedVerbTableIds } from "./released";

const slug = "test-live-loader";
const def = parseCourse({
  course: { slug, title: "Live loader fixture", fromLang: "en", toLang: "tl" },
  units: [
    {
      slug: `${slug}-unit`,
      title: "Unit",
      subtitle: "Practice",
      color: "#0F8287",
      skills: [
        {
          slug: `${slug}-skill`,
          title: "Skill",
          emoji: "🍚",
          description: "Practice",
          lessons: [{ title: "Learning", words: ["kain"], teaches: ["um-test"] }],
          words: [
            { tl: "kain", en: "eat", pos: "verb", ex: ["Kain tayo.", "Let's eat."] },
            { tl: "kanin", en: "rice", pos: "noun", ex: ["Kanin.", "Rice."] },
            { tl: "ako", en: "I", pos: "pronoun", ex: ["Ako.", "Me."] },
            { tl: "isda", en: "fish", pos: "noun", ex: ["Isda.", "Fish."] },
          ],
          verbs: [{ root: "kain", en: "eat", affixes: ["um"] }],
        },
      ],
    },
  ],
  grammar: [
    {
      id: "um-test",
      title: "Verb forms",
      rule: "Practise verb forms.",
      examples: [
        ["Kain tayo.", "Let's eat."],
        ["Kakain ako.", "I will eat."],
      ],
    },
  ],
});
const skill = def.units[0].skills[0];
const forms = conjugate(skill.verbs[0], "um");
const translation = (prompt: string, answer: string) => ({
  type: "type_translation" as const,
  payload: { prompt, promptLang: "en" as const, answers: [answer] },
  source: "HUMAN" as const,
  reviewNote: "Reviewed for release",
  patterns: ["um-test"],
});
const drill = {
  type: "conjugate" as const,
  payload: {
    sentence: "___ ako.",
    translation: "I will eat.",
    root: "kain",
    affix: "um",
    form: "contemplated",
    answers: ["kakain"],
  },
  source: "HUMAN" as const,
  patterns: ["um-test"],
};

let dir: string;

function writeExercises(exercises: (ReturnType<typeof translation> | typeof drill)[]) {
  writeFileSync(
    path.join(dir, "exercises", `${skill.slug}.json`),
    JSON.stringify({
      skill: skill.slug,
      lessons: [{ order: 1, title: "Learning", exercises }],
    }),
  );
}

beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), "tagalingo-live-"));
  mkdirSync(path.join(dir, "exercises"));
  mkdirSync(path.join(dir, "grammar"));
  writeFileSync(
    path.join(dir, "grammar", "verbs.json"),
    JSON.stringify({
      verbs: [{ root: "kain", affix: "um", en: "eat", forms, irregular: [], reviewNote: "Reviewed for release" }],
    }),
  );
});

afterEach(async () => {
  rmSync(dir, { recursive: true, force: true });
  await db.course.deleteMany({ where: { slug } });
  await db.user.deleteMany({ where: { email: "test-live-loader@example.test" } });
});

afterAll(async () => db.$disconnect());

describe("loadLiveContent", () => {
  it("deletes only unreviewed stub drafts (and their emptied runs) in lessons that now ship approved content", async () => {
    await syncCourseStructure(db, def);
    const lesson = await db.lesson.findFirstOrThrow({ where: { skill: { slug: skill.slug } } });
    const run = await db.generationRun.create({
      data: { skillId: lesson.skillId, provider: "stub", model: "stub", exerciseCount: 2 },
    });
    const make = (n: number, extra: Record<string, unknown> = {}) =>
      db.exercise.create({
        data: {
          lessonId: lesson.id,
          order: n,
          type: "type_translation",
          payload: { prompt: `old ${n}`, promptLang: "en", answers: ["x"] },
          status: "DRAFT",
          source: "STUB",
          ...extra,
        },
      });
    const stale = await make(5, { generationRunId: run.id });
    const staleToo = await make(6, { generationRunId: run.id });
    const noted = await make(7, { reviewNote: "Needs work" });
    const human = await make(8, { source: "HUMAN" });
    const rejected = await make(9, { status: "REJECTED" });
    writeExercises([translation("rice", "kanin"), drill]);

    expect(await loadLiveContent(db, def, dir)).toMatchObject({ exercises: { supersededDrafts: 2 } });
    const left = async (ids: string[]) => (await db.exercise.findMany({ where: { id: { in: ids } } })).length;
    expect(await left([stale.id, staleToo.id])).toBe(0);
    expect(await left([noted.id, human.id, rejected.id])).toBe(3);
    expect(await db.generationRun.findUnique({ where: { id: run.id } })).toBeNull();
    expect(await loadLiveContent(db, def, dir)).toMatchObject({ exercises: { supersededDrafts: 0 } });
  });

  it("keeps drafts a person requested, drafts queued after the first approval and drafts a learner answered", async () => {
    await syncCourseStructure(db, def);
    const lesson = await db.lesson.findFirstOrThrow({ where: { skill: { slug: skill.slug } } });
    const user = await db.user.create({
      data: { name: "Learner", email: "test-live-loader@example.test", passwordHash: "x" },
    });
    const studioRun = await db.generationRun.create({
      data: { skillId: lesson.skillId, provider: "stub", model: "stub", requestedById: user.id },
    });
    const make = (n: number, extra: Record<string, unknown> = {}) =>
      db.exercise.create({
        data: {
          lessonId: lesson.id,
          order: n,
          type: "type_translation",
          payload: { prompt: `draft ${n}`, promptLang: "en", answers: ["x"] },
          status: "DRAFT",
          source: "STUB",
          ...extra,
        },
      });
    const requested = await make(5, { generationRunId: studioRun.id });
    const answered = await make(6);
    const attempt = await db.lessonAttempt.create({ data: { userId: user.id, kind: "PRACTICE", lessonId: lesson.id } });
    await db.attemptAnswer.create({
      data: { attemptId: attempt.id, exerciseId: answered.id, correct: true, answer: { text: "x" } },
    });
    writeExercises([translation("rice", "kanin"), drill]);
    await loadLiveContent(db, def, dir);
    const later = await make(7); // queued by Studio or --grammar-only after the release shipped

    expect(await loadLiveContent(db, def, dir)).toMatchObject({ exercises: { supersededDrafts: 0 } });
    const left = await db.exercise.findMany({ where: { id: { in: [requested.id, answered.id, later.id] } } });
    expect(left).toHaveLength(3);
  });

  it("leaves drafts alone in lessons that ship no approved content", async () => {
    await syncCourseStructure(db, def);
    const lesson = await db.lesson.findFirstOrThrow({ where: { skill: { slug: skill.slug } } });
    const draft = await db.exercise.create({
      data: {
        lessonId: lesson.id,
        order: 1,
        type: "type_translation",
        payload: { prompt: "a", promptLang: "en", answers: ["b"] },
        status: "DRAFT",
        source: "STUB",
      },
    });
    await db.$transaction((tx) => deleteSupersededDrafts(tx, [lesson.id]));
    expect(await db.exercise.findUnique({ where: { id: draft.id } })).not.toBeNull();
  });

  it("merges approved content into live lessons and preserves review decisions and learner history", async () => {
    const course = await syncCourseStructure(db, def);
    const lesson = await db.lesson.findFirstOrThrow({ where: { skill: { slug: skill.slug } } });
    const pattern = await db.grammarPattern.findFirstOrThrow({ where: { courseId: course.id } });
    const retired = await db.grammarPattern.create({
      data: {
        courseId: course.id,
        lessonId: lesson.id,
        slug: "retired",
        title: "Retired",
        order: 2,
        card: pattern.card!,
      },
    });
    const user = await db.user.create({
      data: { name: "Learner", email: "test-live-loader@example.test", passwordHash: "x", totalXp: 30 },
    });
    const approved = translation("rice", "kanin");
    const rejected = translation("fish", "isda");
    const draft = translation("I", "ako");
    const addExercise = async (ex: typeof approved, order: number, status: "APPROVED" | "REJECTED" | "DRAFT") =>
      db.exercise.create({
        data: {
          lessonId: lesson.id,
          order,
          status,
          type: ex.type,
          payload: ex.payload,
          source: ex.source,
          reviewNote: "Database review",
        },
      });
    const original = await addExercise(approved, 2, "APPROVED");
    const refused = await addExercise(rejected, 3, "REJECTED");
    const pending = await addExercise(draft, 4, "DRAFT");
    const table = await db.verbTable.create({
      data: { courseId: course.id, root: "kain", affix: "um", en: "eat", forms, status: "DRAFT" },
    });
    const attempt = await db.lessonAttempt.create({
      data: {
        userId: user.id,
        kind: "PRACTICE",
        lessonId: lesson.id,
        patternId: retired.id,
        exerciseIds: [original.id],
      },
    });
    const answer = await db.attemptAnswer.create({
      data: { attemptId: attempt.id, exerciseId: original.id, correct: true, answer: { text: "kanin" } },
    });
    await db.lessonProgress.create({ data: { userId: user.id, lessonId: lesson.id } });
    await db.patternProgress.create({ data: { userId: user.id, patternId: retired.id, attempts: 4 } });
    await db.unit.create({
      data: {
        courseId: course.id,
        slug: `${slug}-local`,
        order: 3,
        title: "Local",
        subtitle: "Local",
        color: "#0F8287",
      },
    });
    const updated = structuredClone(def);
    updated.course.title = "Updated release";
    updated.units.push({
      ...def.units[0],
      slug: `${slug}-new-unit`,
      skills: [{ ...skill, slug: `${slug}-new-skill`, lessons: [{ ...skill.lessons[0], teaches: [] }], verbs: [] }],
    });
    writeExercises([approved, rejected, draft, drill]);

    expect(await loadLiveContent(db, updated, dir)).toMatchObject({
      exercises: {
        added: 1,
        approvedDrafts: 1,
        kept: 1,
        conflicts: [`${skill.slug} lesson 1 exercise 2 (rejected in the database)`],
      },
      verbTables: { added: 0, approvedDrafts: 1, kept: 0, conflicts: [] },
    });
    expect(await loadLiveContent(db, updated, dir)).toMatchObject({
      exercises: {
        added: 0,
        approvedDrafts: 0,
        kept: 3,
        conflicts: [`${skill.slug} lesson 1 exercise 2 (rejected in the database)`],
      },
      verbTables: { added: 0, approvedDrafts: 0, kept: 1, conflicts: [] },
    });
    // The kept row moves to its place in the file (first) and now belongs to the release.
    expect(await db.exercise.findUnique({ where: { id: original.id } })).toEqual({
      ...original,
      order: 1,
      releasedHash: expect.any(String),
      updatedAt: expect.any(Date),
    });
    expect(await db.exercise.findUnique({ where: { id: refused.id } })).toEqual(refused);
    expect(await db.exercise.findUnique({ where: { id: pending.id }, include: { patterns: true } })).toMatchObject({
      status: "APPROVED",
      reviewNote: "Database review",
      patterns: [{ patternId: pattern.id }],
    });
    expect(await db.verbTable.findUnique({ where: { id: table.id } })).toMatchObject({ status: "APPROVED" });
    const added = await db.exercise.findFirstOrThrow({
      where: { lessonId: lesson.id, type: "conjugate" },
      include: { patterns: true },
    });
    expect(added).toMatchObject({ order: 3, status: "APPROVED", patterns: [{ patternId: pattern.id }] });
    expect(await db.lessonAttempt.findUnique({ where: { id: attempt.id } })).toEqual(attempt);
    expect(await db.attemptAnswer.findUnique({ where: { id: answer.id } })).toEqual(answer);
    expect(await db.lessonProgress.count({ where: { userId: user.id, lessonId: lesson.id } })).toBe(1);
    expect(
      await db.patternProgress.findUnique({ where: { userId_patternId: { userId: user.id, patternId: retired.id } } }),
    ).toMatchObject({ attempts: 4 });
    expect(await db.user.findUnique({ where: { id: user.id } })).toMatchObject({ totalXp: 30 });
    const units = await db.unit.findMany({ where: { courseId: course.id }, orderBy: { order: "asc" } });
    expect(units.map(({ slug, order }) => ({ slug, order }))).toEqual([
      { slug: def.units[0].slug, order: 1 },
      { slug: `${slug}-local`, order: 3 },
      { slug: `${slug}-new-unit`, order: 4 },
    ]);
  });

  it("rolls everything back when a new drill disagrees with a verb table already reviewed in the database", async () => {
    writeExercises([]);
    await loadLiveContent(db, def, dir);
    const course = await db.course.findUniqueOrThrow({ where: { slug } });
    const table = await db.verbTable.findFirstOrThrow({ where: { courseId: course.id } });
    await db.verbTable.update({ where: { id: table.id }, data: { forms: { ...forms, contemplated: ["different"] } } });
    const updated = structuredClone(def);
    updated.course.title = "Uncommitted release";
    writeExercises([translation("rice", "kanin"), drill]);

    const error = await loadLiveContent(db, updated, dir).catch((e: Error) => e);
    expect(error).toBeInstanceOf(Error);
    expect((error as Error).message).toMatch(/kakain.*approved/);
    // The cause (a Studio edit of the table) and the remedy are in the message the release log shows.
    expect((error as Error).message).toContain("Verb table kain/um in the database differs from verbs.json");
    expect((error as Error).message).toContain("npm run content:export");
    expect((error as Error).message).toContain("revert it in Studio");
    expect(await db.course.findUnique({ where: { slug } })).toEqual(course);
    expect(await db.exercise.count({ where: { lesson: { skill: { slug: skill.slug } } } })).toBe(0);
    expect(await db.verbTable.findUnique({ where: { id: table.id } })).toMatchObject({
      forms: { contemplated: ["different"] },
    });
  });

  it("fills empty lessons in a partially reviewed release without touching existing exercises", async () => {
    const updated = structuredClone(def);
    const firstLesson = skill.lessons[0];
    updated.units[0].skills[0].lessons.push(
      ...["In review", "Rejected", "Empty"].map((title) => ({ ...firstLesson, title, teaches: [] })),
    );
    const exercise = translation("rice", "kanin");
    writeExercises([exercise]);
    await loadLiveContent(db, updated, dir);
    const lessons = await db.lesson.findMany({ where: { skill: { slug: skill.slug } }, orderBy: { order: "asc" } });
    for (const [index, status] of (["DRAFT", "REJECTED"] as const).entries()) {
      await db.exercise.create({
        data: {
          lessonId: lessons[index + 1].id,
          order: 1,
          type: exercise.type,
          payload: exercise.payload,
          source: exercise.source,
          status,
        },
      });
    }
    const existing = await db.exercise.findMany({
      where: { lessonId: { in: lessons.slice(0, 3).map(({ id }) => id) } },
      orderBy: { id: "asc" },
    });

    const results = await Promise.all([
      generateDraftsForEmptyLessons(db, updated),
      generateDraftsForEmptyLessons(db, updated),
    ]);

    expect(results.map((result) => result.lessons).sort()).toEqual([0, 1]);
    const created = await db.exercise.findMany({ where: { lessonId: lessons[3].id } });
    expect(created.length).toBeGreaterThan(0);
    expect(created).toHaveLength(results[0].drafts + results[1].drafts);
    expect(created.every((row) => row.status === "DRAFT" && row.source === "STUB")).toBe(true);
    await expect(generateDraftsForEmptyLessons(db, updated)).resolves.toEqual({ lessons: 0, drafts: 0, rejected: 0 });
    await expect(
      db.exercise.findMany({
        where: { lessonId: { in: lessons.slice(0, 3).map(({ id }) => id) } },
        orderBy: { id: "asc" },
      }),
    ).resolves.toEqual(existing);
  });

  it("keeps legacy in-progress attempts completable when importing an older draft", async () => {
    await syncCourseStructure(db, def);
    const lesson = await db.lesson.findFirstOrThrow({ where: { skill: { slug: skill.slug } } });
    const user = await db.user.create({
      data: { name: "Learner", email: "test-live-loader@example.test", passwordHash: "x" },
    });
    const approved = translation("rice", "kanin");
    const draft = translation("I", "ako");
    const createdAt = new Date("2025-01-01T00:00:00Z");
    const original = await db.exercise.create({
      data: {
        lessonId: lesson.id,
        order: 1,
        status: "APPROVED",
        type: approved.type,
        payload: approved.payload,
        source: approved.source,
        createdAt,
      },
    });
    const pending = await db.exercise.create({
      data: {
        lessonId: lesson.id,
        order: 2,
        status: "DRAFT",
        type: draft.type,
        payload: draft.payload,
        source: draft.source,
        createdAt,
      },
    });
    const attempt = await db.lessonAttempt.create({
      data: { userId: user.id, kind: "LESSON", lessonId: lesson.id, startedAt: new Date("2025-01-02T00:00:00Z") },
    });
    expect(attempt.exerciseIds).toEqual([]);
    await db.attemptAnswer.create({
      data: { attemptId: attempt.id, exerciseId: original.id, correct: true, answer: { text: "kanin" } },
    });
    writeExercises([approved, draft]);

    await loadLiveContent(db, def, dir);
    await expect(completeAttempt(user.id, attempt.id)).resolves.toMatchObject({ kind: "LESSON" });
    expect(await db.exercise.findUnique({ where: { id: pending.id } })).toEqual(pending);
    expect(await db.exercise.count({ where: { lessonId: lesson.id, status: "APPROVED" } })).toBe(2);
    expect((await loadLiveContent(db, def, dir)).exercises).toMatchObject({ added: 0, approvedDrafts: 0, kept: 2 });
  });

  it("rejects a changed lesson identity even when the release has no exercise files", async () => {
    await syncCourseStructure(db, def);
    const updated = structuredClone(def);
    updated.units[0].skills[0].lessons[0].title = "Replacement lesson";
    await expect(loadLiveContent(db, updated, dir)).rejects.toThrow(/Learning.*Replacement lesson/);
    expect(await db.lesson.findFirst({ where: { skill: { slug: skill.slug } } })).toMatchObject({ title: "Learning" });
  });

  it("can install a fresh course twice concurrently without duplicating content", async () => {
    writeExercises([translation("rice", "kanin"), drill]);
    const results = await Promise.all([loadLiveContent(db, def, dir), loadLiveContent(db, def, dir)]);
    expect(results.map((r) => r.exercises.added).sort()).toEqual([0, 2]);
    expect(results.map((r) => r.verbTables.added).sort()).toEqual([0, 1]);
    expect(await db.exercise.count({ where: { lesson: { skill: { slug: skill.slug } } } })).toBe(2);
    expect(await db.user.count({ where: { email: "test-live-loader@example.test" } })).toBe(0);
  });
  it("re-running an unchanged release only backfills Word.lessonOrder and keeps learners and ids", async () => {
    writeExercises([translation("rice", "kanin"), drill]);
    await loadLiveContent(db, def, dir);
    const snapshot = async () => ({
      exercises: (
        await db.exercise.findMany({ where: { lesson: { skill: { slug: skill.slug } } }, orderBy: { id: "asc" } })
      ).map((e) => [e.id, e.status, e.payload]),
      lessons: (await db.lesson.findMany({ where: { skill: { slug: skill.slug } }, orderBy: { id: "asc" } })).map(
        (l) => [l.id, l.title],
      ),
      words: (await db.word.findMany({ where: { skill: { slug: skill.slug } }, orderBy: { tagalog: "asc" } })).map(
        // lessonOrder is backfilled by the content load, so it is left out of the comparison.
        (w) => {
          const { lessonOrder, ...rest } = w;
          void lessonOrder;
          return rest;
        },
      ),
      verbs: (await db.verbTable.findMany({ where: { course: { slug } }, orderBy: { id: "asc" } })).map((v) => [
        v.id,
        v.status,
      ]),
    });
    const lesson = await db.lesson.findFirstOrThrow({ where: { skill: { slug: skill.slug } } });
    const learner = await db.user.create({
      data: { email: "test-live-loader@example.test", name: "Live", passwordHash: "x" },
    });
    const exerciseId = (await db.exercise.findFirstOrThrow({ where: { lessonId: lesson.id } })).id;
    await db.lessonProgress.create({ data: { userId: learner.id, lessonId: lesson.id } });
    const attempt = await db.lessonAttempt.create({
      data: { userId: learner.id, kind: "LESSON", lessonId: lesson.id, exerciseIds: [exerciseId], status: "COMPLETED" },
    });
    await db.attemptAnswer.create({ data: { attemptId: attempt.id, exerciseId, correct: true, answer: {} } });

    // The state of a database from before the column existed: every lessonOrder null.
    await db.word.updateMany({ where: { skill: { slug: skill.slug } }, data: { lessonOrder: null } });
    const before = await snapshot();
    const result = await loadLiveContent(db, def, dir);

    expect(result.exercises).toMatchObject({ added: 0, approvedDrafts: 0, conflicts: [] });
    expect(result.verbTables).toMatchObject({ added: 0, approvedDrafts: 0, conflicts: [] });
    expect(await snapshot()).toEqual(before);
    const orders = await db.word.findMany({ where: { skill: { slug: skill.slug } }, orderBy: { tagalog: "asc" } });
    // Only "kain" is listed by a lesson (lesson 1); the others are in no lesson.
    expect(orders.map((w) => [w.tagalog, w.lessonOrder])).toEqual([
      ["ako", null],
      ["isda", null],
      ["kain", 1],
      ["kanin", null],
    ]);
    expect(await db.lessonProgress.count({ where: { userId: learner.id } })).toBe(1);
    expect(await db.attemptAnswer.count({ where: { attemptId: attempt.id } })).toBe(1);
  });
});

describe("loadLiveContent with edited shipped content", () => {
  const rice = translation("rice", "kanin");
  const fish = translation("fish", "isda");
  const corrected = translation("a fish", "isda");
  const lessonRows = async () => {
    const lesson = await db.lesson.findFirstOrThrow({ where: { skill: { slug: skill.slug } } });
    return db.exercise.findMany({ where: { lessonId: lesson.id }, orderBy: [{ order: "asc" }, { id: "asc" }] });
  };
  /** The lesson's live exercises in the order the player serves them. */
  const live = async () =>
    (await lessonRows())
      .filter((row) => row.status === "APPROVED")
      .map((row) => (row.payload as { prompt: string }).prompt);
  const unchanged = { added: 0, approvedDrafts: 0, restored: 0, retired: 0, reordered: 0, conflicts: [] };
  const learner = () =>
    db.user.create({ data: { name: "Learner", email: "test-live-loader@example.test", passwordHash: "x" } });

  it("retires an edited exercise learners answered, keeps its history and lets an in-progress attempt finish", async () => {
    writeExercises([rice, fish]);
    await loadLiveContent(db, def, dir);
    const [riceRow, fishRow] = await lessonRows();
    const user = await learner();
    const finished = await db.lessonAttempt.create({
      data: {
        userId: user.id,
        kind: "LESSON",
        lessonId: riceRow.lessonId,
        exerciseIds: [riceRow.id, fishRow.id],
        status: "COMPLETED",
      },
    });
    const history = await db.attemptAnswer.create({
      data: { attemptId: finished.id, exerciseId: fishRow.id, correct: false, answer: { text: "isad" } },
    });
    const attempt = await db.lessonAttempt.create({
      data: { userId: user.id, kind: "LESSON", lessonId: riceRow.lessonId, exerciseIds: [riceRow.id, fishRow.id] },
    });
    await submitAnswer(user.id, attempt.id, riceRow.id, { text: "kanin" });

    writeExercises([rice, corrected]);
    expect((await loadLiveContent(db, def, dir)).exercises).toMatchObject({
      ...unchanged,
      added: 1,
      retired: 1,
      kept: 1,
      warnings: [],
    });
    expect(await live()).toEqual(["rice", "a fish"]);
    expect(await db.exercise.findUniqueOrThrow({ where: { id: fishRow.id } })).toMatchObject({
      status: "RETIRED",
      payload: fishRow.payload,
    });
    expect(await db.attemptAnswer.findUnique({ where: { id: history.id } })).toEqual(history);
    expect(await submitAnswer(user.id, attempt.id, fishRow.id, { text: "isda" })).toMatchObject({ correct: true });
    await expect(completeAttempt(user.id, attempt.id)).resolves.toMatchObject({ kind: "LESSON" });

    expect((await loadLiveContent(db, def, dir)).exercises).toMatchObject({ ...unchanged, kept: 2, warnings: [] });
  });

  it("retires an edited exercise nobody answered, and reverting the edit restores the original row", async () => {
    writeExercises([rice, fish]);
    await loadLiveContent(db, def, dir);
    const [, fishRow] = await lessonRows();

    writeExercises([rice, corrected]);
    expect((await loadLiveContent(db, def, dir)).exercises).toMatchObject({ ...unchanged, added: 1, retired: 1 });
    expect(await db.exercise.findUniqueOrThrow({ where: { id: fishRow.id } })).toMatchObject({ status: "RETIRED" });
    const correctedRow = (await lessonRows()).find((row) => (row.payload as { prompt: string }).prompt === "a fish")!;

    writeExercises([rice, fish]);
    expect((await loadLiveContent(db, def, dir)).exercises).toMatchObject({
      ...unchanged,
      restored: 1,
      retired: 1,
      kept: 1,
    });
    expect(await live()).toEqual(["rice", "fish"]);
    expect(await db.exercise.findUniqueOrThrow({ where: { id: fishRow.id } })).toMatchObject({
      status: "APPROVED",
      order: 2,
    });
    expect(await db.exercise.findUniqueOrThrow({ where: { id: correctedRow.id } })).toMatchObject({
      status: "RETIRED",
    });
    expect((await loadLiveContent(db, def, dir)).exercises).toMatchObject({ ...unchanged, kept: 2 });
  });

  it("keeps and reports approved exercises the release doesn't own: Studio approvals and Studio edits", async () => {
    writeExercises([rice, fish]);
    await loadLiveContent(db, def, dir);
    const [riceRow, fishRow] = await lessonRows();
    const reviewer = await learner();
    const studioFish = { ...fish.payload, prompt: "fish (Studio)" };
    await db.exercise.update({ where: { id: fishRow.id }, data: { payload: studioFish, reviewedById: reviewer.id } });
    const approved = await db.exercise.create({
      data: {
        lessonId: riceRow.lessonId,
        order: 3,
        type: "type_translation",
        payload: { prompt: "water", promptLang: "en", answers: ["tubig"] },
        source: "CLAUDE",
        status: "APPROVED",
        reviewedById: reviewer.id,
        reviewedAt: new Date(),
      },
    });

    writeExercises([corrected, rice]);
    const lesson = `${skill.slug} lesson 1`;
    const warnings = [
      `${lesson}: approved exercise ${fishRow.id} is not in the release (kept)`,
      `${lesson}: approved exercise ${approved.id} is not in the release (kept)`,
    ];
    expect((await loadLiveContent(db, def, dir)).exercises).toMatchObject({
      ...unchanged,
      added: 1,
      kept: 1,
      reordered: 3,
      warnings,
    });
    expect(await live()).toEqual(["a fish", "rice", "fish (Studio)", "water"]);
    expect((await loadLiveContent(db, def, dir)).exercises).toMatchObject({ ...unchanged, kept: 2, warnings });
  });

  it("owns what the seed imported: an edited seeded exercise is retired and an edited seeded table updated", async () => {
    await syncCourseStructure(db, def);
    writeExercises([rice, fish]);
    await importVerbTables(db, def, dir);
    await importApprovedExercises(db, dir);
    writeExercises([rice, corrected]);
    writeFileSync(
      path.join(dir, "grammar", "verbs.json"),
      JSON.stringify({ verbs: [{ root: "kain", affix: "um", en: "to eat", forms, irregular: [], reviewNote: "" }] }),
    );

    const result = await loadLiveContent(db, def, dir);
    expect(result.exercises).toMatchObject({ ...unchanged, added: 1, retired: 1, kept: 1, warnings: [] });
    expect(result.verbTables).toMatchObject({ added: 0, updated: 1, kept: 0, conflicts: [], warnings: [] });
    expect(await live()).toEqual(["rice", "a fish"]);
  });

  it("owns exactly the rows the migration's backfill fingerprinted: approved ones with no reviewer", async () => {
    const course = await syncCourseStructure(db, def);
    const lesson = await db.lesson.findFirstOrThrow({ where: { skill: { slug: skill.slug } } });
    const reviewer = await learner();
    const make = (entry: typeof rice, status: "APPROVED" | "DRAFT", reviewedById: string | null = null) =>
      db.exercise.create({
        data: {
          lessonId: lesson.id,
          order: 1,
          type: entry.type,
          payload: entry.payload,
          source: entry.source,
          status,
          reviewedById,
        },
      });
    const shipped = await make(rice, "APPROVED");
    await make(fish, "APPROVED", reviewer.id);
    await make(corrected, "DRAFT");
    const table = await db.verbTable.create({
      data: { courseId: course.id, root: "kain", affix: "um", en: "eat", forms, status: "APPROVED" },
    });
    await db.verbTable.create({
      data: {
        courseId: course.id,
        root: "kain",
        affix: "mag",
        en: "eat",
        forms,
        status: "APPROVED",
        reviewedById: reviewer.id,
      },
    });

    // Run the migration's own UPDATE statements, scoped to this fixture so other test files are unaffected.
    const migrations = path.join(process.cwd(), "prisma", "migrations");
    const folder = readdirSync(migrations).find((name) => name.endsWith("_exercise_retired_release_hash"))!;
    const sql = readFileSync(path.join(migrations, folder, "migration.sql"), "utf8");
    const updates = sql.match(/^UPDATE[\s\S]*?;/gm)!;
    expect(updates).toHaveLength(2);
    for (const update of updates) {
      const scope = update.includes('"Exercise"') ? `"lessonId" = '${lesson.id}'` : `"courseId" = '${course.id}'`;
      await db.$executeRawUnsafe(update.replace("WHERE", `WHERE ${scope} AND`));
    }

    expect(await releasedExerciseIds(db, [lesson.id])).toEqual(new Set([shipped.id]));
    expect(await releasedVerbTableIds(db, course.id)).toEqual(new Set([table.id]));
  });

  it("fails the load, naming the Studio-edited table and the remedy, when a kept drill disagrees with it", async () => {
    writeExercises([drill]);
    await loadLiveContent(db, def, dir);
    const table = await db.verbTable.findFirstOrThrow({ where: { course: { slug } } });
    await db.verbTable.update({ where: { id: table.id }, data: { forms: { ...forms, contemplated: ["kakainin"] } } });

    await expect(loadLiveContent(db, def, dir)).rejects.toThrow(
      new RegExp(
        `${skill.slug} lesson 1 exercise 1: Answer "kakain" is not in the approved contemplated form of kain \\(um\\)\\.\\n` +
          "Verb table kain/um in the database differs from verbs.json \\(approved table in the database\\)",
      ),
    );
    expect((await lessonRows()).map((row) => row.status)).toEqual(["APPROVED"]);
  });

  it("updates an edited verb table the release owns in place, and leaves a Studio edit as a conflict", async () => {
    writeExercises([drill]);
    await loadLiveContent(db, def, dir);
    const table = await db.verbTable.findFirstOrThrow({ where: { course: { slug } } });
    const verbsFile = path.join(dir, "grammar", "verbs.json");
    const shipVerb = (en: string) =>
      writeFileSync(
        verbsFile,
        JSON.stringify({ verbs: [{ root: "kain", affix: "um", en, forms, irregular: [], reviewNote: "Corrected" }] }),
      );

    shipVerb("to eat");
    expect((await loadLiveContent(db, def, dir)).verbTables).toMatchObject({ updated: 1, kept: 0, conflicts: [] });
    expect(await db.verbTable.findUniqueOrThrow({ where: { id: table.id } })).toMatchObject({
      en: "to eat",
      status: "APPROVED",
      reviewNote: "Corrected",
    });
    expect((await loadLiveContent(db, def, dir)).verbTables).toMatchObject({ updated: 0, kept: 1, warnings: [] });

    await db.verbTable.update({ where: { id: table.id }, data: { en: "to eat (Studio)" } });
    shipVerb("to dine");
    expect((await loadLiveContent(db, def, dir)).verbTables).toMatchObject({
      updated: 0,
      conflicts: ["kain/um (approved table in the database)"],
    });
    expect(await db.verbTable.findUniqueOrThrow({ where: { id: table.id } })).toMatchObject({ en: "to eat (Studio)" });
  });
});
