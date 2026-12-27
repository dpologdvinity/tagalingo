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
import { DEV_AUTH_SECRET, LOCAL_DATABASE_URL } from "./env-defaults";

/** Trimmed optional string; an empty value counts as unset. */
const optionalText = z
  .string()
  .trim()
  .optional()
  .transform((v) => v || undefined);

/** Case-insensitive choice, matching how the selectors read these variables. */
const choice = <T extends [string, ...string[]]>(values: T) =>
  z.string().trim().toLowerCase().pipe(z.enum(values)).optional();

const schema = z.object({
  DATABASE_URL: z.url().default(LOCAL_DATABASE_URL),
  AUTH_SECRET: z.string().default(DEV_AUTH_SECRET),
  HEART_REFILL_MINUTES: z.coerce
    .number()
    .int()
    .positive()
    .max(24 * 60)
    .default(30),
  ANTHROPIC_API_KEY: optionalText,
  ANTHROPIC_MODEL: optionalText,
  CONTENT_GENERATOR: choice(["claude", "stub"]),
  CHAT_TUTOR: choice(["claude", "stub"]),
  GOOGLE_TTS_API_KEY: optionalText,
  DEMO_CAN_REVIEW: z.enum(["true", "false"]).optional(),
  VERCEL_GIT_COMMIT_SHA: optionalText,
});

export type Env = z.infer<typeof schema>;

export type EnvResult = { ok: true; env: Env } | { ok: false; problems: string[] };

/** Smallest AUTH_SECRET accepted in production (`npx auth secret` makes 44). */
export const MIN_PRODUCTION_SECRET_LENGTH = 32;

/**
 * Validate `source` as the process environment. Problems name the variable and the rule it broke,
 * never its value, so they are safe to log.
 */
export function parseEnv(source: Record<string, string | undefined>, nodeEnv = source.NODE_ENV): EnvResult {
  const isProd = nodeEnv === "production";
  const present = Object.fromEntries(Object.entries(source).filter(([, v]) => v !== undefined && v !== ""));
  const parsed = schema.safeParse(present);
  const problems: string[] = parsed.success
    ? []
    : parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message.replace(/^Invalid input: /, "")}`);

  if (isProd) {
    if (!present.DATABASE_URL) problems.push("DATABASE_URL: required in production");
    if (!present.AUTH_SECRET) problems.push("AUTH_SECRET: required in production");
    else if (present.AUTH_SECRET === DEV_AUTH_SECRET) problems.push("AUTH_SECRET: must not be the development secret");
    else if (present.AUTH_SECRET.length < MIN_PRODUCTION_SECRET_LENGTH) {
      problems.push(`AUTH_SECRET: must be at least ${MIN_PRODUCTION_SECRET_LENGTH} characters`);
    }
  }
  return problems.length || !parsed.success ? { ok: false, problems } : { ok: true, env: parsed.data };
}

let cached: Env | null = null;

/** The parsed environment, validated on first use. Throws, naming the broken variables. */
export function getEnv(): Env {
  if (cached) return cached;
  const result = parseEnv(process.env);
  if (!result.ok) throw new Error(`Invalid environment: ${result.problems.join("; ")}`);
  cached = result.env;
  return cached;
}

/** Startup check used by `instrumentation.ts`: throw one error listing every problem. */
export function validateEnv(source: Record<string, string | undefined> = process.env): Env {
  const result = parseEnv(source);
  if (!result.ok) {
    throw new Error(`Invalid environment configuration:\n${result.problems.map((p) => `  - ${p}`).join("\n")}`);
  }
  return result.env;
}

export const heartRefillMs = () => getEnv().HEART_REFILL_MINUTES * 60_000;
