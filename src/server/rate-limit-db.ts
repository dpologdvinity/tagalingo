import "server-only";
/**
 * Postgres-backed fixed-window rate limiting shared by every server instance (rules live in
 * `lib/rate-limit.ts`). Distinct from `server/rate-limit.ts`, the per-instance token bucket that
 * guards chat and text-to-speech.
 */
import { db } from "@/lib/db";
import { shouldPurge, type Decision, type Rule } from "@/lib/rate-limit";
import { purgeStaleExplanations } from "./explanation-cache";

/** A bucket is only deleted this long after its window ended. */
const PURGE_AFTER_MS = 24 * 3600 * 1000;

/** At most one purge per process in this window, so a burst of log-ins doesn't queue DELETEs. */
const PURGE_MIN_INTERVAL_MS = 60_000;
let lastPurgeAt = 0;

/** Let the next `consume` purge again (tests only). */
export function resetPurgeThrottle(): void {
  lastPurgeAt = 0;
}

/**
 * Start a purge if this process has not purged within `PURGE_MIN_INTERVAL_MS` of `wall` (epoch ms), and
 * return its promise (the number of buckets deleted); return null when the throttle says to skip. The same
 * sweep drops stale cached explanations (`explanation-cache.ts`). Taking the clock as an argument lets
 * tests drive the throttle without sleeping.
 */
export function maybePurge(wall: number, now: Date): Promise<number> | null {
  if (!shouldPurge(lastPurgeAt, wall, PURGE_MIN_INTERVAL_MS)) return null;
  lastPurgeAt = wall;
  return Promise.all([purgeExpiredBuckets(now), purgeStaleExplanations(now)]).then(([buckets]) => buckets);
}

type Row = { count: number; windowStart: Date };

/**
 * Record one attempt for `key` and say whether it is allowed. A single `INSERT … ON CONFLICT DO
 * UPDATE` makes the read-modify-write atomic, so a parallel burst cannot slip past the limit; the
 * CASE expressions mirror `decide` in `lib/rate-limit.ts`.
 */
export async function consume(key: string, rule: Rule, now: Date = new Date()): Promise<Decision> {
  const windowMs = rule.windowSeconds * 1000;
  const rows = await db.$queryRaw<Row[]>`
    INSERT INTO "RateLimitBucket" ("key", "count", "windowStart", "updatedAt")
    VALUES (${key}, 1, ${now}::timestamp, ${now}::timestamp)
    ON CONFLICT ("key") DO UPDATE SET
      "count" = CASE WHEN "RateLimitBucket"."windowStart" <= ${now}::timestamp - (${windowMs}::double precision * interval '1 millisecond')
                     THEN 1 ELSE "RateLimitBucket"."count" + 1 END,
      "windowStart" = CASE WHEN "RateLimitBucket"."windowStart" <= ${now}::timestamp - (${windowMs}::double precision * interval '1 millisecond')
                           THEN ${now}::timestamp ELSE "RateLimitBucket"."windowStart" END,
      "updatedAt" = ${now}::timestamp
    RETURNING "count", "windowStart"`;
  const { count, windowStart } = rows[0];
  const allowed = count <= rule.limit;
  const retryAfterSeconds = allowed
    ? 0
    : Math.max(1, Math.ceil((windowStart.getTime() + windowMs - now.getTime()) / 1000));
  // Every consume sweeps out stale buckets (one indexed DELETE, not awaited so a log-in never waits on it, at most once a minute per process),
  // so no cron job is needed and the privacy policy can state that counters are gone about a day after last use.
  void maybePurge(Date.now(), now)?.catch((e) => console.error("rate-limit purge failed", e));
  return { allowed, retryAfterSeconds, next: { count, windowStart } };
}

/** Forget `key`, for example a successful login clearing that email's failed-attempt count. */
export async function resetBucket(key: string): Promise<void> {
  await db.rateLimitBucket.deleteMany({ where: { key } });
}

/** Delete buckets whose last update is over a day old (every window is shorter than that), via the `updatedAt` index. */
export async function purgeExpiredBuckets(now: Date = new Date()): Promise<number> {
  const { count } = await db.rateLimitBucket.deleteMany({
    where: { updatedAt: { lt: new Date(now.getTime() - PURGE_AFTER_MS) } },
  });
  return count;
}
