import { describe, expect, it } from "vitest";
import {
  RATE_LIMITS,
  clientIp,
  decide,
  emailChangeKey,
  forgotEmailKey,
  forgotIpKey,
  limitMessage,
  loginEmailKey,
  retryInMinutes,
  shouldPurge,
  verifyResendIpKey,
  verifyResendKey,
  type Bucket,
  type Rule,
} from "./rate-limit";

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

describe("clientIp on Fly", () => {
  const h = (o: Record<string, string>) => new Headers(o);
  it("trusts only Fly-Client-IP and ignores forgeable headers", () => {
    const headers = h({ "fly-client-ip": "203.0.113.7", "x-forwarded-for": "6.6.6.6", "x-real-ip": "7.7.7.7" });
    expect(clientIp(headers, { onFly: true })).toBe("203.0.113.7");
  });
  it("does not fall back to x-forwarded-for when Fly-Client-IP is missing", () => {
    expect(clientIp(h({ "x-forwarded-for": "6.6.6.6" }), { onFly: true })).toBe("unknown");
  });
  it("ignores Fly-Client-IP off Fly, where it is client-supplied", () => {
    expect(clientIp(h({ "fly-client-ip": "6.6.6.6", "x-forwarded-for": "198.51.100.1" }))).toBe("198.51.100.1");
  });
});

describe("clientIp IPv6", () => {
  const ip = (v: string) => clientIp(new Headers({ "x-forwarded-for": v }));
  it("keys an address by its /64 so a client cannot rotate through its own prefix", () => {
    expect(ip("2001:db8:1:2:aaaa:bbbb:cccc:dddd")).toBe("2001:db8:1:2::/64");
    expect(ip("2001:DB8:1:2:1::9")).toBe("2001:db8:1:2::/64");
    expect(ip("2001:db8::1")).toBe("2001:db8:0:0::/64");
  });
  it("leaves IPv4 and IPv4-mapped addresses alone", () => {
    expect(ip("::ffff:203.0.113.9")).toBe("::ffff:203.0.113.9");
  });
});

describe("retryInMinutes", () => {
  it("rounds up with a one-minute floor and pluralises", () => {
    expect(retryInMinutes(1)).toBe("1 minute");
    expect(retryInMinutes(61)).toBe("2 minutes");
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
    expect(RATE_LIMITS.follow).toEqual({ limit: 60, windowSeconds: 3600 });
    expect(RATE_LIMITS.userSearch).toEqual({ limit: 60, windowSeconds: 600 });
    expect(RATE_LIMITS.connections).toEqual({ limit: 120, windowSeconds: 600 });
    expect(RATE_LIMITS.usernameChange).toEqual({ limit: 5, windowSeconds: 86_400 });
    expect(RATE_LIMITS.profileReport).toEqual({ limit: 10, windowSeconds: 86_400 });
  });
  it("limits account emails per address, per learner and per IP, so nobody can flood an inbox", () => {
    expect(RATE_LIMITS.forgotPasswordEmail).toEqual({ limit: 3, windowSeconds: 3600 });
    expect(RATE_LIMITS.forgotPasswordIp).toEqual({ limit: 20, windowSeconds: 3600 });
    expect(RATE_LIMITS.verifyResend).toEqual({ limit: 5, windowSeconds: 3600 });
    expect(RATE_LIMITS.verifyResendIp).toEqual({ limit: 20, windowSeconds: 3600 });
    expect(RATE_LIMITS.emailChange).toEqual({ limit: 5, windowSeconds: 86_400 });
    expect(forgotEmailKey("  Ana@Example.COM ")).toBe("forgot:email:ana@example.com");
    expect(forgotIpKey("192.0.2.1")).toBe("forgot:ip:192.0.2.1");
    // Per-learner keys end in the id, so account deletion's `endsWith` sweep clears them.
    expect(verifyResendKey("u1")).toBe("verify:user:u1");
    expect(verifyResendIpKey("192.0.2.1")).toBe("verify:ip:192.0.2.1");
    expect(emailChangeKey("u1")).toBe("email-change:user:u1");
  });
});

describe("shouldPurge", () => {
  it("allows the first purge, then at most one per interval", () => {
    expect(shouldPurge(0, 1_000_000, 60_000)).toBe(true);
    expect(shouldPurge(1_000_000, 1_030_000, 60_000)).toBe(false);
    expect(shouldPurge(1_000_000, 1_059_999, 60_000)).toBe(false);
    expect(shouldPurge(1_000_000, 1_060_000, 60_000)).toBe(true);
  });
});
