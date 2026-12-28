/**
 * Upkeep of the `AnswerExplanation` cache (Claude-written "Explain my answer" texts). A cached text can
 * quote a learner's answer, so it isn't kept forever: rows written more than `EXPLANATION_TTL_DAYS` ago are
 * deleted by the same throttled sweep that purges stale rate-limit buckets (`rate-limit-db.ts`). A purged
 * text is simply written again the next time someone gives that answer.
 */
import "server-only";
import { db } from "@/lib/db";

/** A cached explanation is deleted this many days after it was last written. */
export const EXPLANATION_TTL_DAYS = 90;

/** Delete cached explanations last written over `EXPLANATION_TTL_DAYS` ago, via the `updatedAt` index. */
export async function purgeStaleExplanations(now: Date = new Date()): Promise<number> {
  const { count } = await db.answerExplanation.deleteMany({
    where: { updatedAt: { lt: new Date(now.getTime() - EXPLANATION_TTL_DAYS * 24 * 3600 * 1000) } },
  });
  return count;
}
