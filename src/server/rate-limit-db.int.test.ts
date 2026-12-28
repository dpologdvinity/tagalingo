/**
 * Integration tests for the Postgres rate-limit store: counting, window expiry, reset, cleanup and
 * a parallel burst that must not slip past the limit.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { db } from "@/lib/db";
import type { Rule } from "@/lib/rate-limit";
import { consume, maybePurge, purgeExpiredBuckets, resetBucket, resetPurgeThrottle } from "./rate-limit-db";

const rule: Rule = { limit: 3, windowSeconds: 600 };
const t0 = new Date("2026-12-27T10:00:00Z");
const at = (s: number) => new Date(t0.getTime() + s * 1000);
let n = 0;
const key = () => `test:${Date.now()}-${n++}`;

describe("consume", () => {
  it("allows up to the limit and then reports the time left", async () => {
    const k = key();
    const results = [];
    for (const s of [0, 10, 20, 30]) results.push(await consume(k, rule, at(s)));
    expect(results.map((r) => r.allowed)).toEqual([true, true, true, false]);
    expect(results[3].retryAfterSeconds).toBe(570);
  });

  it("starts a new window after expiry", async () => {
    const k = key();
    for (const s of [0, 1, 2, 3]) await consume(k, rule, at(s));
    expect((await consume(k, rule, at(601))).allowed).toBe(true);
  });

  it("keeps keys independent", async () => {
    const [a, b] = [key(), key()];
    for (const s of [0, 1, 2, 3]) await consume(a, rule, at(s));
    expect((await consume(b, rule, at(4))).allowed).toBe(true);
  });

  it("lets exactly `limit` of a parallel burst through", async () => {
    const k = key();
    const burst = await Promise.all(Array.from({ length: 20 }, () => consume(k, rule, t0)));
    expect(burst.filter((r) => r.allowed)).toHaveLength(rule.limit);
  });
});

describe("retention", () => {
  it("every consume deletes buckets idle for over a day, so counters do not linger", async () => {
    const stale = key();
    const old = new Date(Date.now() - 2 * 24 * 3600 * 1000);
    await db.rateLimitBucket.create({ data: { key: stale, count: 1, windowStart: old, updatedAt: old } });
    resetPurgeThrottle();
    await consume(key(), rule, new Date());
    // The purge runs in the background, so wait for it.
    await vi.waitFor(async () => expect(await db.rateLimitBucket.findUnique({ where: { key: stale } })).toBeNull());
  });
});

describe("purge throttle", () => {
  afterEach(resetPurgeThrottle); // the test leaves the slot taken a minute into the future

  it("purges at most once a minute per process", async () => {
    const wall = Date.now();
    const stale = key();
    const old = new Date(wall - 2 * 24 * 3600 * 1000);
    const makeStale = () =>
      db.rateLimitBucket.create({ data: { key: stale, count: 1, windowStart: old, updatedAt: old } });
    await makeStale();
    resetPurgeThrottle();
    expect(await maybePurge(wall, new Date(wall))).toBeGreaterThanOrEqual(1); // takes the purge slot
    await makeStale();
    expect(maybePurge(wall + 59_000, new Date(wall + 59_000))).toBeNull();
    expect(await db.rateLimitBucket.findUnique({ where: { key: stale } })).not.toBeNull();
    expect(await maybePurge(wall + 60_000, new Date(wall + 60_000))).toBeGreaterThanOrEqual(1);
    expect(await db.rateLimitBucket.findUnique({ where: { key: stale } })).toBeNull();
  });
});

describe("resetBucket and purgeExpiredBuckets", () => {
  it("resetBucket forgets the count", async () => {
    const k = key();
    for (const s of [0, 1, 2, 3]) await consume(k, rule, at(s));
    await resetBucket(k);
    expect((await consume(k, rule, at(4))).allowed).toBe(true);
  });

  it("purgeExpiredBuckets deletes only buckets whose window ended over a day ago", async () => {
    const [old, recent] = [key(), key()];
    await consume(old, rule, new Date(Date.now() - 3 * 24 * 3600 * 1000));
    await consume(recent, rule, new Date());
    await purgeExpiredBuckets();
    expect(await db.rateLimitBucket.findUnique({ where: { key: old } })).toBeNull();
    expect(await db.rateLimitBucket.findUnique({ where: { key: recent } })).not.toBeNull();
  });
});
