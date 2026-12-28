/**
 * Upkeep of the `AnswerExplanation` cache (Claude-written "Explain my answer" texts) inside the app: rows written
 * more than `EXPLANATION_TTL_DAYS` ago are deleted by the same throttled sweep that purges stale rate-limit buckets
 * (`rate-limit-db.ts`). The rule lives in `lib/explain/prune.ts`, which the scheduled `reminders:send` run also
 * calls, so the table stays trimmed whether or not anyone signs in.
 */
import "server-only";
import { db } from "@/lib/db";
import { EXPLANATION_TTL_DAYS, pruneOldExplanations } from "@/lib/explain/prune";

export { EXPLANATION_TTL_DAYS };

/** Delete cached explanations last written over `EXPLANATION_TTL_DAYS` ago. */
export function purgeStaleExplanations(now: Date = new Date()): Promise<number> {
  return pruneOldExplanations(db, now);
}
