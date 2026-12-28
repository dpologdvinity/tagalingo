/**
 * Retention for the "Explain my answer" cache: an `AnswerExplanation` last written more than
 * `EXPLANATION_TTL_DAYS` ago is deleted. A cached text can quote a learner's answer, so it isn't kept forever, and a
 * purged text is simply written again the next time someone gives that answer. `updatedAt` is when the text was
 * written (a cache hit doesn't touch it). Takes a Prisma client so both callers share it: the app's throttled
 * rate-limit sweep (`server/explanation-cache.ts`) and the plain-Node `reminders:send` run.
 */
import type { PrismaClient } from "@/generated/prisma/client";

/** A cached explanation is deleted this many days after it was last written. */
export const EXPLANATION_TTL_DAYS = 90;

/** Delete explanations last written over `EXPLANATION_TTL_DAYS` before `now`, via the `updatedAt` index. */
export async function pruneOldExplanations(prisma: PrismaClient, now: Date = new Date()): Promise<number> {
  const cutoff = new Date(now.getTime() - EXPLANATION_TTL_DAYS * 86_400_000);
  const { count } = await prisma.answerExplanation.deleteMany({ where: { updatedAt: { lt: cutoff } } });
  return count;
}
