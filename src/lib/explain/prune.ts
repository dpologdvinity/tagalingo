/**
 * Retention for the "Explain my answer" cache: an `AnswerExplanation` last written more than
 * `EXPLANATION_RETENTION_DAYS` ago is deleted, so the table can't grow without bound and old texts get rewritten
 * from today's facts the next time someone asks. `updatedAt` is when the text was written (a cache hit doesn't
 * touch it). Takes a Prisma client so the plain-Node `reminders:send` run can call it; it runs on every run.
 */
import type { PrismaClient } from "@/generated/prisma/client";

export const EXPLANATION_RETENTION_DAYS = 90;

/** Delete explanations older than the retention window at `now`; returns how many went. */
export async function pruneOldExplanations(prisma: PrismaClient, now: Date = new Date()): Promise<number> {
  const cutoff = new Date(now.getTime() - EXPLANATION_RETENTION_DAYS * 86_400_000);
  const { count } = await prisma.answerExplanation.deleteMany({ where: { updatedAt: { lt: cutoff } } });
  return count;
}
