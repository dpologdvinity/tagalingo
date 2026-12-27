import { describe, expect, it } from "vitest";
import { RATE_LIMITS, clientIp, decide, limitMessage, loginEmailKey, type Bucket, type Rule } from "./rate-limit";

const rule: Rule = { limit: 3, windowSeconds: 600 };
const t0 = new Date("2026-12-27T10:00:00Z");
const at = (s: number) => new Date(t0.getTime() + s * 1000);

describe("decide", () => {
  it("starts a window on the first attempt", () => {
    const d = decide(null, t0, rule);
    expect(d).toEqual({ allowed: true, retryAfterSeconds: 0, next: { count: 1, windowStart: t0 } });
  });

  it("allows attempts up to the limit, then refuses with the time left in the window", () => {
    let bucket: Bucket | null = null;
    const results = [0, 10, 20, 30].map((s) => {
      const d = decide(bucket, at(s), rule);
      bucket = d.next;
      return d;
    });
    expect(results.map((d) => d.allowed)).toEqual([true, true, true, false]);
    expect(results[3].retryAfterSeconds).toBe(570);
  });

  it("opens a fresh window once the old one has expired", () => {
    const full: Bucket = { count: 9, windowStart: t0 };
    const d = decide(full, at(600), rule);
    expect(d.allowed).toBe(true);
    expect(d.next).toEqual({ count: 1, windowStart: at(600) });
  });
});

describe("clientIp", () => {
  const h = (o: Record<string, string>) => new Headers(o);
  it("takes the first x-forwarded-for entry", () => {
    expect(clientIp(h({ "x-forwarded-for": " 203.0.113.9 , 10.0.0.1" }))).toBe("203.0.113.9");
  });
  it("falls back to x-real-ip, then unknown", () => {
    expect(clientIp(h({ "x-real-ip": "198.51.100.4" }))).toBe("198.51.100.4");
    expect(clientIp(h({}))).toBe("unknown");
    expect(clientIp(h({ "x-forwarded-for": " , " }))).toBe("unknown");
  });
  it("truncates absurdly long values so a key cannot grow without bound", () => {
    expect(clientIp(h({ "x-forwarded-for": "a".repeat(500) })).length).toBe(64);
  });
});

describe("limitMessage and keys", () => {
  it("rounds up to whole minutes, minimum one", () => {
    expect(limitMessage(1)).toBe("Too many attempts. Try again in 1 minute.");
    expect(limitMessage(61)).toBe("Too many attempts. Try again in 2 minutes.");
    expect(limitMessage(900)).toBe("Too many attempts. Try again in 15 minutes.");
  });
  it("normalizes the email in the login key", () => {
    expect(loginEmailKey("  Ana@Example.COM ")).toBe("login:email:ana@example.com");
  });
  it("ships the agreed limits", () => {
    expect(RATE_LIMITS.loginEmail).toEqual({ limit: 10, windowSeconds: 900 });
    expect(RATE_LIMITS.loginIp).toEqual({ limit: 30, windowSeconds: 900 });
    expect(RATE_LIMITS.signupIp).toEqual({ limit: 5, windowSeconds: 3600 });
    expect(RATE_LIMITS.generateDrafts).toEqual({ limit: 20, windowSeconds: 3600 });
  });
});
