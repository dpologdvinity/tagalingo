/**
 * Typed, validated access to environment variables.
 *
 * Outside production every variable has a safe default so `npm run dev` works on a fresh
 * clone with no `.env`. In production `DATABASE_URL` and a real `AUTH_SECRET` (at least 32
 * characters, not the dev default) are required. `src/instrumentation.ts` calls `validateEnv()`
 * at startup so a misconfigured deploy fails loudly, listing the variable names that are wrong;
 * values are never printed.
 */
import { z } from "zod";
import { CHALLENGE } from "./game/challenge";
import { DEV_AUTH_SECRET, LOCAL_DATABASE_URL } from "./env-defaults";
import { emailFromEnv, type EmailConfig } from "./email/config";
import { vapidFromEnv, type VapidConfig } from "./reminders/config";

/** The usual spellings of "on" for a boolean flag; anything else is off. */
export function isTruthyFlag(value: string | undefined): boolean {
  return ["true", "1", "yes", "on"].includes((value ?? "").trim().toLowerCase());
}

/** The variables whose failure to parse is fatal; every other variable falls back to its default with a warning. */
const requiredSchema = z.object({
  DATABASE_URL: z.url().default(LOCAL_DATABASE_URL),
  AUTH_SECRET: z.string().default(DEV_AUTH_SECRET),
});

export type Env = z.infer<typeof requiredSchema> & {
  HEART_REFILL_MINUTES: number;
  /** Length of a speed round in seconds (default 60; end-to-end tests shorten it). Server-side only. */
  CHALLENGE_SECONDS: number;
  ANTHROPIC_API_KEY?: string;
  ANTHROPIC_MODEL?: string;
  CONTENT_GENERATOR?: "claude" | "stub";
  CHAT_TUTOR?: "claude" | "stub";
  /** "Explain my answer": Claude (with a key) or `stub`, the rule-based explainer. */
  EXPLAINER?: "claude" | "stub";
  /** Fresh Claude explanations app-wide per day (default 500; 0 turns them off). Past it, the rules explain. */
  EXPLAIN_CLAUDE_DAILY_MAX: number;
  GOOGLE_TTS_API_KEY?: string;
  /** Lets the public demo account use the Studio in production. */
  DEMO_CAN_REVIEW: boolean;
  /** Build identifier shown by /api/health. */
  APP_VERSION?: string;
  VERCEL_GIT_COMMIT_SHA?: string;
  /** Set by Fly.io on every machine; switches client-IP detection to the trusted header. */
  FLY_APP_NAME?: string;
  /** Web-push keys for daily reminders; null (reminders hidden, sender a no-op) unless all three are valid. */
  VAPID: VapidConfig | null;
  /** Bearer token for `POST /api/cron/reminders`; unset (route answers 404) unless at least 32 characters. */
  CRON_SECRET?: string;
  /** Account emails (reset, verification, email change); provider "none" (forms answer, nothing sent) unless configured. */
  EMAIL: EmailConfig;
};

export type EnvResult =
  { ok: true; env: Env; warnings: string[] } | { ok: false; problems: string[]; warnings: string[] };

/** Default app-wide daily ceiling on fresh Claude explanations (`EXPLAIN_CLAUDE_DAILY_MAX`). */
export const DEFAULT_EXPLAIN_CLAUDE_DAILY_MAX = 500;

/** Smallest CRON_SECRET accepted (`openssl rand -base64 32` makes 44). */
export const MIN_CRON_SECRET_LENGTH = 32;

/** Smallest AUTH_SECRET accepted in production (`npx auth secret` makes 44). */
export const MIN_PRODUCTION_SECRET_LENGTH = 32;

/**
 * Validate `source` as the process environment. Problems (fatal) and warnings (a bad optional value
 * that was dropped for its default) name the variable and the rule, never the value, so both are safe
 * to log. Only `DATABASE_URL` and, in production, `AUTH_SECRET` can stop the app: a typo in an
 * optional secret must not turn a restart into an outage.
 */
export function parseEnv(source: Record<string, string | undefined>, nodeEnv = source.NODE_ENV): EnvResult {
  const isProd = nodeEnv === "production";
  const present = Object.fromEntries(
    Object.entries(source)
      .filter(([, v]) => v !== undefined && v.trim() !== "")
      .map(([k, v]) => [k, v!.trim()]),
  );
  const warnings: string[] = [];

  const required = requiredSchema.safeParse(present);
  const problems: string[] = required.success
    ? []
    : required.error.issues.map((i) => `${i.path.join(".")}: ${i.message.replace(/^Invalid input: /, "")}`);
  if (isProd) {
    if (!present.DATABASE_URL) problems.push("DATABASE_URL: required in production");
    if (!present.AUTH_SECRET) problems.push("AUTH_SECRET: required in production");
    else if (present.AUTH_SECRET === DEV_AUTH_SECRET) problems.push("AUTH_SECRET: must not be the development secret");
    else if (present.AUTH_SECRET.length < MIN_PRODUCTION_SECRET_LENGTH) {
      problems.push(`AUTH_SECRET: must be at least ${MIN_PRODUCTION_SECRET_LENGTH} characters`);
    }
  }

  const choice = (name: "CONTENT_GENERATOR" | "CHAT_TUTOR" | "EXPLAINER") => {
    const v = present[name]?.toLowerCase();
    if (v === undefined) return undefined;
    if (v === "claude" || v === "stub") return v;
    warnings.push(`${name}: expected "claude" or "stub"; ignoring it`);
    return undefined;
  };
  const minutes = Number(present.HEART_REFILL_MINUTES ?? 30);
  const minutesOk = Number.isInteger(minutes) && minutes > 0 && minutes <= 24 * 60;
  if (!minutesOk) warnings.push("HEART_REFILL_MINUTES: expected a whole number of minutes up to 1440; using 30");
  const seconds = Number(present.CHALLENGE_SECONDS ?? CHALLENGE.defaultSeconds);
  const secondsValid = Number.isInteger(seconds) && seconds >= CHALLENGE.minSeconds && seconds <= 300;
  if (!secondsValid) {
    warnings.push(
      `CHALLENGE_SECONDS: expected a whole number of seconds from ${CHALLENGE.minSeconds} to 300; using ${CHALLENGE.defaultSeconds}`,
    );
  }
  // A shortened round exists for the end-to-end tests. On a deployed app (Fly sets FLY_APP_NAME) it is
  // ignored, so copying the CI environment into a deploy can't make real rounds shorter.
  const deployed = Boolean(present.FLY_APP_NAME);
  const secondsOverridden = secondsValid && seconds !== CHALLENGE.defaultSeconds;
  if (deployed && secondsOverridden) {
    warnings.push(`CHALLENGE_SECONDS: ignored on a deployed app; using ${CHALLENGE.defaultSeconds}`);
  }
  const secondsUsed = secondsValid && !deployed ? seconds : CHALLENGE.defaultSeconds;
  const dailyMax = Number(present.EXPLAIN_CLAUDE_DAILY_MAX ?? DEFAULT_EXPLAIN_CLAUDE_DAILY_MAX);
  const dailyMaxOk = Number.isInteger(dailyMax) && dailyMax >= 0;
  if (!dailyMaxOk) {
    warnings.push(
      `EXPLAIN_CLAUDE_DAILY_MAX: expected a whole number, 0 or more; using ${DEFAULT_EXPLAIN_CLAUDE_DAILY_MAX}`,
    );
  }
  const demoRaw = present.DEMO_CAN_REVIEW;
  if (demoRaw !== undefined && !["true", "false", "1", "0", "yes", "no", "on", "off"].includes(demoRaw.toLowerCase())) {
    warnings.push("DEMO_CAN_REVIEW: expected true or false; treating it as false");
  }

  const vapid = vapidFromEnv(present);
  warnings.push(...vapid.warnings);
  const email = emailFromEnv(present, isProd);
  warnings.push(...email.warnings);
  const cronSecretOk = present.CRON_SECRET !== undefined && present.CRON_SECRET.length >= MIN_CRON_SECRET_LENGTH;
  if (present.CRON_SECRET !== undefined && !cronSecretOk) {
    warnings.push(`CRON_SECRET: must be at least ${MIN_CRON_SECRET_LENGTH} characters; the cron route stays closed`);
  }

  if (problems.length || !required.success) return { ok: false, problems, warnings };
  return {
    ok: true,
    warnings,
    env: {
      ...required.data,
      HEART_REFILL_MINUTES: minutesOk ? minutes : 30,
      CHALLENGE_SECONDS: secondsUsed,
      ANTHROPIC_API_KEY: present.ANTHROPIC_API_KEY,
      ANTHROPIC_MODEL: present.ANTHROPIC_MODEL,
      CONTENT_GENERATOR: choice("CONTENT_GENERATOR"),
      CHAT_TUTOR: choice("CHAT_TUTOR"),
      EXPLAINER: choice("EXPLAINER"),
      EXPLAIN_CLAUDE_DAILY_MAX: dailyMaxOk ? dailyMax : DEFAULT_EXPLAIN_CLAUDE_DAILY_MAX,
      GOOGLE_TTS_API_KEY: present.GOOGLE_TTS_API_KEY,
      DEMO_CAN_REVIEW: isTruthyFlag(demoRaw),
      APP_VERSION: present.APP_VERSION,
      VERCEL_GIT_COMMIT_SHA: present.VERCEL_GIT_COMMIT_SHA,
      FLY_APP_NAME: present.FLY_APP_NAME,
      VAPID: vapid.config,
      CRON_SECRET: cronSecretOk ? present.CRON_SECRET : undefined,
      EMAIL: email.config,
    },
  };
}

let cached: Env | null = null;
const warned = new Set<string>();

/** Log each env warning once per process, however many times the environment is parsed. */
function warnOnce(warnings: string[]): void {
  for (const w of warnings) {
    if (warned.has(w)) continue;
    warned.add(w);
    console.warn(`[env] ${w}`);
  }
}

/** The parsed environment, validated on first use. Throws, naming the broken variables. */
export function getEnv(): Env {
  if (cached) return cached;
  const result = parseEnv(process.env);
  if (!result.ok) throw new Error(`Invalid environment: ${result.problems.join("; ")}`);
  warnOnce(result.warnings);
  cached = result.env;
  return cached;
}

/** Startup check used by `instrumentation.ts`: throw one error listing every problem. */
export function validateEnv(source: Record<string, string | undefined> = process.env): Env {
  const result = parseEnv(source);
  warnOnce(result.warnings);
  if (!result.ok) throw new Error(envProblemsMessage(result.problems));
  return result.env;
}

const envProblemsMessage = (problems: string[]) =>
  `Invalid environment configuration:\n${problems.map((p) => `  - ${p}`).join("\n")}`;

/**
 * Boot-time check for `instrumentation.ts`. In production a fatal problem is logged (variable names
 * and rules only, never values) and the process exits non-zero, so the platform sees a failed start
 * instead of a server that answers 500 to everything. Outside production it throws, which `next dev`
 * shows as an error overlay.
 */
export function checkEnvAtBoot(
  source: Record<string, string | undefined> = process.env,
  exit: (code: number) => never = process.exit,
  log: Pick<Console, "error"> = console,
): void {
  const result = parseEnv(source);
  warnOnce(result.warnings);
  if (result.ok) return;
  const message = envProblemsMessage(result.problems);
  if (source.NODE_ENV !== "production") throw new Error(message);
  log.error(`[env] ${message}\nRefusing to start.`);
  exit(1);
}

export const heartRefillMs = () => getEnv().HEART_REFILL_MINUTES * 60_000;
export const challengeMs = () => getEnv().CHALLENGE_SECONDS * 1000;
export const explainClaudeDailyMax = () => getEnv().EXPLAIN_CLAUDE_DAILY_MAX;
