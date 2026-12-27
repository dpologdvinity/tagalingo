import { describe, expect, it } from "vitest";
import { DEV_AUTH_SECRET } from "./env-defaults";
import { parseEnv, validateEnv } from "./env";

const secret = "x".repeat(32);
const prod = { NODE_ENV: "production", DATABASE_URL: "postgresql://u:p@db:5432/app", AUTH_SECRET: secret };

describe("parseEnv in production", () => {
  it("accepts a complete configuration", () => {
    expect(parseEnv(prod).ok).toBe(true);
  });

  it("lists every missing required variable", () => {
    const r = parseEnv({ NODE_ENV: "production" });
    expect(r).toEqual({
      ok: false,
      problems: ["DATABASE_URL: required in production", "AUTH_SECRET: required in production"],
    });
  });

  it("rejects a short or development AUTH_SECRET without echoing it", () => {
    const short = parseEnv({ ...prod, AUTH_SECRET: "short-secret-value" });
    expect(short).toEqual({ ok: false, problems: ["AUTH_SECRET: must be at least 32 characters"] });
    expect(JSON.stringify(short)).not.toContain("short-secret-value");
    expect(parseEnv({ ...prod, AUTH_SECRET: DEV_AUTH_SECRET }).ok).toBe(false);
  });

  it("treats an empty value as unset", () => {
    expect(parseEnv({ ...prod, AUTH_SECRET: "" }).ok).toBe(false);
  });
});

describe("parseEnv in development", () => {
  it("passes with nothing set and falls back to defaults", () => {
    const r = parseEnv({ NODE_ENV: "development" });
    expect(r.ok && r.env.AUTH_SECRET).toBe(DEV_AUTH_SECRET);
    expect(r.ok && r.env.HEART_REFILL_MINUTES).toBe(30);
  });

  it("accepts a short secret", () => {
    expect(parseEnv({ NODE_ENV: "development", AUTH_SECRET: "short" }).ok).toBe(true);
  });
});

describe("optional keys", () => {
  it("types the optional keys and rejects bad enum values and numbers", () => {
    const ok = parseEnv({ ...prod, ANTHROPIC_API_KEY: " sk-test ", CONTENT_GENERATOR: "stub" });
    expect(ok.ok && ok.env.ANTHROPIC_API_KEY).toBe("sk-test");
    const bad = parseEnv({ ...prod, CONTENT_GENERATOR: "gpt", HEART_REFILL_MINUTES: "soon" });
    expect(!bad.ok && bad.problems.map((p) => p.split(":")[0]).sort()).toEqual([
      "CONTENT_GENERATOR",
      "HEART_REFILL_MINUTES",
    ]);
  });
});

describe("validateEnv", () => {
  it("throws one error naming each problem", () => {
    expect(() => validateEnv({ NODE_ENV: "production" })).toThrow(/DATABASE_URL: required[\s\S]*AUTH_SECRET: required/);
  });
});
