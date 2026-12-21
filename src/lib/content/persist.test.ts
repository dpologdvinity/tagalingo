import { describe, expect, it, vi } from "vitest";
import type { Prisma, PrismaClient } from "@/generated/prisma/client";
import { parseCourse } from "./course";
import { generateDraftsForEmptyLessons } from "./persist";

const def = parseCourse({
  course: { slug: "test", title: "Test course", fromLang: "en", toLang: "tl" },
  units: [
    {
      slug: "test-unit",
      title: "Unit",
      subtitle: "Food",
      color: "#0F8287",
      skills: [
        {
          slug: "food",
          title: "Food",
          emoji: "🍚",
          description: "Food words",
          lessons: [{ title: "At the table", words: ["kanin", "isda", "sabaw", "tinapay"] }],
          words: [
            { tl: "kanin", en: "rice", pos: "noun", ex: ["May kanin.", "There is rice."] },
            { tl: "isda", en: "fish", pos: "noun", ex: ["May isda.", "There is fish."] },
            { tl: "sabaw", en: "soup", pos: "noun", ex: ["May sabaw.", "There is soup."] },
            { tl: "tinapay", en: "bread", pos: "noun", ex: ["May tinapay.", "There is bread."] },
          ],
        },
      ],
    },
  ],
});

function mockDraftStore() {
  const lesson = { id: "lesson-id", order: 1, title: "At the table", skill: { slug: "food" } };
  const writes = {
    $queryRaw: vi.fn(),
    exercise: {
      findMany: vi.fn().mockResolvedValue([]),
      createManyAndReturn: vi.fn(async ({ data }: { data: Prisma.ExerciseCreateManyInput[] }) =>
        data.map(({ order }) => ({ id: `draft-${order}`, order })),
      ),
    },
    generationRun: { create: vi.fn().mockResolvedValue({ id: "run-id" }) },
    exercisePattern: { createMany: vi.fn() },
  };
  const reads = {
    course: { findUnique: vi.fn().mockResolvedValue({ id: "course-id" }) },
    lesson: { findMany: vi.fn().mockResolvedValue([lesson]), findUniqueOrThrow: vi.fn().mockResolvedValue(lesson) },
    skill: { findUniqueOrThrow: vi.fn().mockResolvedValue({ id: "skill-id", unit: { courseId: "course-id" } }) },
    verbTable: { findMany: vi.fn().mockResolvedValue([]) },
    grammarPattern: { findMany: vi.fn().mockResolvedValue([]) },
  };
  const prisma = { ...reads, $transaction: vi.fn((write) => write(writes)) } as unknown as PrismaClient;
  return { lesson, prisma, reads, writes };
}

describe("generateDraftsForEmptyLessons", () => {
  it("queues offline drafts for current lessons and skips lessons removed from the definition", async () => {
    const { lesson, prisma, reads, writes } = mockDraftStore();
    reads.lesson.findMany.mockResolvedValue([{ ...lesson, order: 2, title: "Removed lesson" }, lesson]);

    const result = await generateDraftsForEmptyLessons(prisma, def);

    expect(result).toMatchObject({ lessons: 1, rejected: 0 });
    expect(result.drafts).toBeGreaterThan(0);
    expect(reads.lesson.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { skill: { unit: { courseId: "course-id" } }, exercises: { none: {} } } }),
    );
    expect(reads.lesson.findUniqueOrThrow).toHaveBeenCalledTimes(1);
    expect(reads.lesson.findUniqueOrThrow).toHaveBeenCalledWith({
      where: { skillId_order: { skillId: "skill-id", order: 1 } },
    });
    const [draftWrite] = writes.exercise.createManyAndReturn.mock.calls[0];
    expect(draftWrite.data).toHaveLength(result.drafts);
    expect(draftWrite.data.every((draft) => draft.status === "DRAFT" && draft.source === "STUB")).toBe(true);
  });

  it("checks lesson identity before generating against a different installed release", async () => {
    const { lesson, prisma, reads } = mockDraftStore();
    reads.lesson.findMany.mockResolvedValue([{ ...lesson, title: "Renamed lesson" }]);

    await expect(generateDraftsForEmptyLessons(prisma, def)).rejects.toThrow(/food lesson 1 differs/);
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });
});
