/**
 * Pure rules for the Postgres-backed fixed-window rate limiter (the store is `server/rate-limit-db.ts`).
 *
 * A bucket counts attempts since `windowStart`; once the window is `windowSeconds` old the next
 * attempt starts a new one. `decide` is the reference for what the atomic SQL upsert does, so the
 * rules can be unit-tested without a database.
 */

export type Rule = { limit: number; windowSeconds: number };
export type Bucket = { count: number; windowStart: Date };
export type Decision = { allowed: boolean; retryAfterSeconds: number; next: Bucket };

/** Tunable limits. Login counts attempts; sign-up counts every submit that gets past form validation. */
export const RATE_LIMITS = {
  loginEmail: { limit: 10, windowSeconds: 15 * 60 },
  loginIp: { limit: 30, windowSeconds: 15 * 60 },
  signupIp: { limit: 5, windowSeconds: 60 * 60 },
  generateDrafts: { limit: 20, windowSeconds: 60 * 60 },
} as const satisfies Record<string, Rule>;

/** Record one attempt against `bucket` (null when none exists) at `now`. */
export function decide(bucket: Bucket | null, now: Date, rule: Rule): Decision {
  const expired = !bucket || now.getTime() - bucket.windowStart.getTime() >= rule.windowSeconds * 1000;
  const next: Bucket = expired
    ? { count: 1, windowStart: now }
    : { count: bucket.count + 1, windowStart: bucket.windowStart };
  const allowed = next.count <= rule.limit;
  const retryAfterSeconds = allowed
    ? 0
    : Math.max(1, Math.ceil((next.windowStart.getTime() + rule.windowSeconds * 1000 - now.getTime()) / 1000));
  return { allowed, retryAfterSeconds, next };
}

/**
 * Client address for limiting only: the first `x-forwarded-for` entry, else `x-real-ip`, else
 * "unknown". Clients can forge these headers, so never use the result for anything but a rate key.
 */
export function clientIp(headers: Headers): string {
  const forwarded = headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  const ip = forwarded || headers.get("x-real-ip")?.trim() || "unknown";
  return ip.slice(0, 64);
}

/** Per-email login bucket key, normalized the way sign-in normalizes the email. */
export const loginEmailKey = (email: string) => `login:email:${email.trim().toLowerCase()}`;
export const loginIpKey = (ip: string) => `login:ip:${ip}`;
export const signupIpKey = (ip: string) => `signup:ip:${ip}`;
export const generateDraftsKey = (userId: string) => `generate:user:${userId}`;

/** The copy shown on the log-in and sign-up forms; the same whether or not the email exists. */
export function limitMessage(retryAfterSeconds: number): string {
  const minutes = Math.max(1, Math.ceil(retryAfterSeconds / 60));
  return `Too many attempts. Try again in ${minutes} ${minutes === 1 ? "minute" : "minutes"}.`;
}
