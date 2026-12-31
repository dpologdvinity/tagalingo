/**
 * Integration tests for loading stories: a repeat load changes nothing, an edit retires the served version and
 * adds the new one, a revert restores the original row, a dropped story keeps its row and progress, and a
 * version changed outside a release is left alone. Uses a course of its own so shipped content is untouched.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import { storyFixture } from "@/test/story-fixture";
import { parseCourse } from "./course";
import { syncCourseStructure } from "./persist";
import { mergeStories } from "./story-load";
import { parseStory, type StoryFile } from "./story-schema";

const slug = "test-story-loader";
const def = parseCourse({
  course: { slug, title: "Story loader fixture", fromLang: "en", toLang: "tl" },
  units: [
    {
      slug: `${slug}-unit`,
      title: "Unit",
      subtitle: "Stories",
      color: "#0F8287",
      skills: [
        {
          slug: `${slug}-skill`,
          title: "Skill",
          emoji: "📖",
          description: "Stories",
          lessons: [{ title: "Learning", words: ["kain"] }],
          words: ["kain", "kanin", "ako", "isda"].map((tl) => ({ tl, en: tl, pos: "noun", ex: [`${tl}.`, `${tl}.`] })),
        },
      ],
    },
  ],
});

let courseId: string;
let n = 0;
/** A story of the fixture course with a slug of its own, optionally edited. */
const story = (edit = "Morning at home."): StoryFile => {
  const raw = storyFixture();
  raw.steps[0] = { type: "line", tl: "Umaga sa bahay.", en: edit };
  return { ...parseStory(raw), unit: `${slug}-unit`, slug: `${slug}-${n}` };
};
const load = (files: StoryFile[]) => db.$transaction((tx) => mergeStories(tx, courseId, files));
const versions = (storySlug: string) =>
  db.storyVersion.findMany({
    where: { story: { courseId, slug: storySlug } },
    orderBy: { createdAt: "asc" },
    select: { id: true, status: true, releasedHash: true },
  });

beforeAll(async () => {
  courseId = (await db.$transaction((tx) => syncCourseStructure(tx, def, { live: true }))).id;
});

// The fixture course goes with its stories, so other suites that list stories only see the shipped ones.
afterAll(async () => {
  await db.course.delete({ where: { id: courseId } });
});

describe("mergeStories", () => {
  it("adds a new story once; a repeat load changes nothing", async () => {
    n++;
    const file = story();
    expect(await load([file])).toMatchObject({ added: 1, kept: 0, retired: 0 });
    const [first] = await versions(file.slug);
    expect(first).toMatchObject({ status: "APPROVED", releasedHash: expect.any(String) });
    expect(await load([file])).toMatchObject({ added: 0, kept: 1, retired: 0 });
    expect(await versions(file.slug)).toEqual([first]);
  });

  it("retires the served version on an edit, keeps progress, and restores the original on a revert", async () => {
    n++;
    const original = story();
    await load([original]);
    const storyRow = await db.story.findFirstOrThrow({ where: { courseId, slug: original.slug } });
    const user = await db.user.create({
      data: { email: `story-loader-${Date.now()}-${n}@test.local`, name: "Reader", passwordHash: "x" },
    });
    const [v1] = await versions(original.slug);
    const attempt = await db.storyAttempt.create({ data: { userId: user.id, versionId: v1.id } });
    await db.storyProgress.create({
      data: {
        userId: user.id,
        storyId: storyRow.id,
        firstCompletedAt: new Date(),
        lastCompletedAt: new Date(),
        bestCorrect: 4,
        bestTotal: 4,
        xpAwarded: 20,
      },
    });

    expect(await load([{ ...story("Morning, at home."), slug: original.slug }])).toMatchObject({
      added: 1,
      retired: 1,
    });
    const afterEdit = await versions(original.slug);
    expect(afterEdit.map((v) => v.status)).toEqual(["RETIRED", "APPROVED"]);
    expect(await db.storyAttempt.findUnique({ where: { id: attempt.id } })).toMatchObject({ versionId: v1.id });
    expect(await db.storyProgress.count({ where: { storyId: storyRow.id } })).toBe(1);

    expect(await load([original])).toMatchObject({ added: 0, restored: 1, retired: 1 });
    const reverted = await versions(original.slug);
    expect(reverted.map((v) => [v.id, v.status])).toEqual([
      [v1.id, "APPROVED"],
      [afterEdit[1].id, "RETIRED"],
    ]);
  });

  it("retires the served version of a story the files drop, keeping the story and its progress", async () => {
    n++;
    const file = story();
    await load([file]);
    await load([]);
    expect((await versions(file.slug)).map((v) => v.status)).toEqual(["RETIRED"]);
    expect(await db.story.count({ where: { courseId, slug: file.slug } })).toBe(1);
  });

  it("leaves a served version changed outside a release alone, as a conflict", async () => {
    n++;
    const file = story();
    await load([file]);
    const [v1] = await versions(file.slug);
    await db.storyVersion.update({ where: { id: v1.id }, data: { payload: { ...file.payload, speakers: [] } } });
    const counts = await load([{ ...story("Edited in the release."), slug: file.slug }]);
    expect(counts.conflicts).toEqual([expect.stringContaining(file.slug)]);
    expect((await versions(file.slug)).map((v) => v.status)).toEqual(["APPROVED"]);
  });

  it("allows only one served version per story in the database", async () => {
    n++;
    const file = story();
    await load([file]);
    const storyRow = await db.story.findFirstOrThrow({ where: { courseId, slug: file.slug } });
    await expect(db.storyVersion.create({ data: { storyId: storyRow.id, payload: {} } })).rejects.toThrow();
  });
});
