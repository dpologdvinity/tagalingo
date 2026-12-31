import { describe, expect, it, vi } from "vitest";
import { DEV_AUTH_SECRET } from "./env-defaults";
import { checkEnvAtBoot, isTruthyFlag, parseEnv, validateEnv } from "./env";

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
      warnings: [],
      problems: ["DATABASE_URL: required in production", "AUTH_SECRET: required in production"],
    });
  });

  it("rejects a short or development AUTH_SECRET without echoing it", () => {
    const short = parseEnv({ ...prod, AUTH_SECRET: "short-secret-value" });
    expect(short).toEqual({ ok: false, warnings: [], problems: ["AUTH_SECRET: must be at least 32 characters"] });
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
    expect(r.ok && r.env.CHALLENGE_SECONDS).toBe(60);
    expect(r.ok && r.env.EXPLAIN_CLAUDE_DAILY_MAX).toBe(500);
  });

  it("reads EXPLAIN_CLAUDE_DAILY_MAX as a whole number, 0 switching fresh Claude explanations off", () => {
    const read = (v: string) => parseEnv({ NODE_ENV: "development", EXPLAIN_CLAUDE_DAILY_MAX: v });
    expect(read("750")).toMatchObject({ ok: true, env: { EXPLAIN_CLAUDE_DAILY_MAX: 750 }, warnings: [] });
    expect(read("0")).toMatchObject({ ok: true, env: { EXPLAIN_CLAUDE_DAILY_MAX: 0 } });
    for (const bad of ["lots", "-1", "2.5"]) {
      const r = read(bad);
      expect(r).toMatchObject({ ok: true, env: { EXPLAIN_CLAUDE_DAILY_MAX: 500 } });
      expect(r.warnings.join()).toMatch(/^EXPLAIN_CLAUDE_DAILY_MAX:/);
    }
  });

  it("accepts a short secret", () => {
    expect(parseEnv({ NODE_ENV: "development", AUTH_SECRET: "short" }).ok).toBe(true);
  });
});

describe("optional keys", () => {
  it("types the optional keys", () => {
    const ok = parseEnv({
      ...prod,
      ANTHROPIC_API_KEY: " sk-test ",
      CONTENT_GENERATOR: " Stub ",
      APP_VERSION: "abc123",
    });
    expect(ok.ok && ok.env.ANTHROPIC_API_KEY).toBe("sk-test");
    expect(ok.ok && ok.env.CONTENT_GENERATOR).toBe("stub");
    expect(ok.ok && ok.env.APP_VERSION).toBe("abc123");
  });

  it("never fails a production boot over an optional value: it warns by name and falls back", () => {
    const r = parseEnv({
      ...prod,
      CHAT_TUTOR: "gpt",
      CONTENT_GENERATOR: "x",
      EXPLAINER: "always",
      HEART_REFILL_MINUTES: "soon",
      CHALLENGE_SECONDS: "9",
      DEMO_CAN_REVIEW: "maybe",
    });
    expect(r.ok).toBe(true);
    expect(r.warnings.map((w) => w.split(":")[0]).sort()).toEqual([
      "CHALLENGE_SECONDS",
      "CHAT_TUTOR",
      "CONTENT_GENERATOR",
      "DEMO_CAN_REVIEW",
      "EXPLAINER",
      "HEART_REFILL_MINUTES",
    ]);
    expect(JSON.stringify(r.warnings)).not.toMatch(/gpt|soon|maybe|always/);
    expect(r.ok && r.env.EXPLAINER).toBeUndefined();
    expect(r.ok && r.env.CHAT_TUTOR).toBeUndefined();
    expect(r.ok && r.env.HEART_REFILL_MINUTES).toBe(30);
    expect(r.ok && r.env.CHALLENGE_SECONDS).toBe(60);
    expect(r.ok && r.env.DEMO_CAN_REVIEW).toBe(false);
  });

  it.each(["true", "TRUE", "True", "1", " yes "])("reads DEMO_CAN_REVIEW=%s as true", (v) => {
    const r = parseEnv({ ...prod, DEMO_CAN_REVIEW: v });
    expect(r.ok && r.env.DEMO_CAN_REVIEW).toBe(true);
    expect(r.warnings).toEqual([]);
  });

  it("still makes a bad DATABASE_URL fatal", () => {
    expect(parseEnv({ ...prod, DATABASE_URL: "not a url" }).ok).toBe(false);
  });
});

describe("validateEnv", () => {
  it("throws one error naming each problem", () => {
    expect(() => validateEnv({ NODE_ENV: "production" })).toThrow(/DATABASE_URL: required[\s\S]*AUTH_SECRET: required/);
  });
});

describe("isTruthyFlag", () => {
  it("accepts the usual spellings of true only", () => {
    expect(["true", "TRUE", "1", "Yes", " on "].map(isTruthyFlag)).toEqual([true, true, true, true, true]);
    expect(["false", "", "0", "maybe", undefined].map(isTruthyFlag)).toEqual([false, false, false, false, false]);
  });
});

describe("checkEnvAtBoot", () => {
  // process.exit never returns; the stand-in throws so the code after it cannot run either.
  const fakeExit = () =>
    vi.fn((): never => {
      throw new Error("exit called");
    });

  it("logs the problems (names, no values) and exits 1 in production", () => {
    const code = fakeExit();
    const error = vi.fn();
    expect(() =>
      checkEnvAtBoot({ NODE_ENV: "production", AUTH_SECRET: "short-secret-value" }, code, { error }),
    ).toThrow("exit called");
    expect(code).toHaveBeenCalledWith(1);
    const logged = String(error.mock.calls[0][0]);
    expect(logged).toMatch(/DATABASE_URL: required[\s\S]*AUTH_SECRET: must be at least/);
    expect(logged).not.toContain("short-secret-value");
  });

  it("does not exit when the environment is valid", () => {
    const code = fakeExit();
    checkEnvAtBoot(
      { NODE_ENV: "production", DATABASE_URL: "postgresql://u:p@h:5432/d", AUTH_SECRET: "x".repeat(40) },
      code,
      { error: vi.fn() },
    );
    expect(code).not.toHaveBeenCalled();
  });

  it("throws instead of exiting outside production", () => {
    const code = fakeExit();
    expect(() => checkEnvAtBoot({ NODE_ENV: "development", DATABASE_URL: "not a url" }, code)).toThrow(
      /Invalid environment/,
    );
    expect(code).not.toHaveBeenCalled();
  });
});

describe("CHALLENGE_SECONDS", () => {
  it("accepts 10 to 300 seconds", () => {
    expect(parseEnv({ NODE_ENV: "development", CHALLENGE_SECONDS: "10" })).toMatchObject({
      ok: true,
      env: { CHALLENGE_SECONDS: 10 },
    });
    expect(parseEnv({ NODE_ENV: "development", CHALLENGE_SECONDS: "301" }).warnings).toHaveLength(1);
    expect(parseEnv({ NODE_ENV: "development", CHALLENGE_SECONDS: "9" }).warnings).toHaveLength(1);
  });

  it("is ignored, with a warning, on a deployed app (FLY_APP_NAME set), so a copied CI value can't shorten rounds", () => {
    const r = parseEnv({ ...prod, FLY_APP_NAME: "tagalingo", CHALLENGE_SECONDS: "10" });
    expect(r.ok && r.env.CHALLENGE_SECONDS).toBe(60);
    expect(r.warnings.some((w) => w.startsWith("CHALLENGE_SECONDS: ignored"))).toBe(true);
  });

  it("stays quiet on a deployed app when it is unset or the default", () => {
    expect(parseEnv({ ...prod, FLY_APP_NAME: "tagalingo" }).warnings).toEqual([]);
    expect(parseEnv({ ...prod, FLY_APP_NAME: "tagalingo", CHALLENGE_SECONDS: "60" }).warnings).toEqual([]);
  });
});

describe("VAPID keys", () => {
  const keys = {
    VAPID_PUBLIC_KEY: Buffer.concat([Buffer.from([4]), Buffer.alloc(64, 1)]).toString("base64url"),
    VAPID_PRIVATE_KEY: Buffer.alloc(32, 2).toString("base64url"),
    VAPID_SUBJECT: "mailto:hello@example.org",
  };

  it("are optional: reminders are off without them", () => {
    const result = parseEnv(prod);
    expect(result.ok && result.env.VAPID).toBeNull();
    expect(result.warnings).toEqual([]);
  });

  it("switch reminders on when all three are valid", () => {
    const result = parseEnv({ ...prod, ...keys });
    expect(result.ok && result.env.VAPID?.subject).toBe("mailto:hello@example.org");
  });

  it("never stop a production boot: a partial set warns and leaves reminders off", () => {
    const result = parseEnv({ ...prod, VAPID_PUBLIC_KEY: keys.VAPID_PUBLIC_KEY });
    expect(result.ok && result.env.VAPID).toBeNull();
    expect(result.warnings).toEqual(["VAPID_PRIVATE_KEY, VAPID_SUBJECT: missing; reminders are off"]);
  });
});

describe("CRON_SECRET", () => {
  it("is optional: the cron route stays closed without it", () => {
    const result = parseEnv(prod);
    expect(result.ok && result.env.CRON_SECRET).toBeUndefined();
  });

  it("is used when it is long enough to resist guessing", () => {
    const result = parseEnv({ ...prod, CRON_SECRET: "c".repeat(32) });
    expect(result.ok && result.env.CRON_SECRET).toBe("c".repeat(32));
  });

  it("is ignored, with a warning that doesn't echo it, when short", () => {
    const result = parseEnv({ ...prod, CRON_SECRET: "short-secret" });
    expect(result.ok && result.env.CRON_SECRET).toBeUndefined();
    expect(result.warnings).toEqual(["CRON_SECRET: must be at least 32 characters; the cron route stays closed"]);
  });
});

describe("account email", () => {
  it("is off in production until a provider is configured, without a warning", () => {
    const result = parseEnv(prod);
    expect(result.ok && result.env.EMAIL).toMatchObject({ provider: "none", deliverable: false });
    expect(result.warnings).toEqual([]);
  });

  it("logs to the console in development", () => {
    const result = parseEnv({}, "development");
    expect(result.ok && result.env.EMAIL).toMatchObject({ provider: "console", deliverable: true, logLinks: true });
  });

  it("never stops a production boot: a half-configured provider warns and stays off", () => {
    const result = parseEnv({ ...prod, EMAIL_PROVIDER: "resend", FLY_APP_NAME: "tagalingo" });
    expect(result.ok && result.env.EMAIL.provider).toBe("none");
    expect(result.warnings).toEqual(["RESEND_API_KEY: missing; account emails are off"]);
  });
});
