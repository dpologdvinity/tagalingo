/**
 * Integration test for the explanation retention prune: texts last written more than 90 days ago are deleted,
 * newer ones stay.
 */
import { describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import { EXPLANATION_TTL_DAYS, pruneOldExplanations } from "./prune";

const DAY_MS = 86_400_000;

describe("pruneOldExplanations", () => {
  it(`deletes explanations last written more than ${EXPLANATION_TTL_DAYS} days ago`, async () => {
    const now = new Date("2026-12-28T12:00:00Z");
    const exercise = await db.exercise.findFirstOrThrow({ select: { id: true } });
    const user = await db.user.create({
      data: { email: `prune-${Date.now()}@test.local`, name: "Prune", passwordHash: "x" },
    });
    const row = (answerHash: string, daysAgo: number) => ({
      exerciseId: exercise.id,
      answerHash,
      factsHash: "f",
      text: "An explanation.",
      model: "test",
      userId: user.id,
      createdAt: new Date(now.getTime() - 200 * DAY_MS),
      updatedAt: new Date(now.getTime() - daysAgo * DAY_MS),
    });
    const tag = `prune-${Date.now()}`;
    await db.answerExplanation.createMany({
      data: [row(`${tag}-old`, 91), row(`${tag}-edge`, 89), row(`${tag}-new`, 0)],
    });

    const deleted = await pruneOldExplanations(db, now);

    expect(deleted).toBeGreaterThanOrEqual(1);
    const left = await db.answerExplanation.findMany({
      where: { answerHash: { startsWith: tag } },
      select: { answerHash: true },
      orderBy: { answerHash: "asc" },
    });
    expect(left.map((r) => r.answerHash)).toEqual([`${tag}-edge`, `${tag}-new`]);
  });
});
