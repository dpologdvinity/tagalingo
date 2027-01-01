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
  // Social actions, per signed-in learner. Follow counts unfollows too, so toggling cannot be used to spam.
  follow: { limit: 60, windowSeconds: 60 * 60 },
  /** Friend streak invites, per learner per day: at most five can be open at once, so this only stops invite-cancel spam. */
  friendStreakInvite: { limit: 20, windowSeconds: 24 * 60 * 60 },
  userSearch: { limit: 60, windowSeconds: 10 * 60 },
  connections: { limit: 120, windowSeconds: 10 * 60 },
  usernameChange: { limit: 5, windowSeconds: 24 * 60 * 60 },
  profileReport: { limit: 10, windowSeconds: 24 * 60 * 60 },
  /** Speed-round starts per learner: a round lasts a minute, so an honest learner stays far below this. */
  challengeStart: { limit: 30, windowSeconds: 60 * 60 },
  // One test-out try per unit per hour, so the jump-ahead test can't be brute-forced by retrying.
  testOut: { limit: 1, windowSeconds: 60 * 60 },
  // A placement is free for a learner who hasn't played yet; any retake spends this one hourly try, like a test-out.
  placementRetake: { limit: 1, windowSeconds: 60 * 60 },
  /** Deleting an account: a wrong confirmation counts too, so the box can't be used to guess an email. */
  accountDelete: { limit: 5, windowSeconds: 60 * 60 },
  /** Data export builds a full JSON of the learner's record, so it is metered like the other heavy reads. */
  dataExport: { limit: 10, windowSeconds: 60 * 60 },
  /** "Explain my answer", per learner: one press per answer in a lesson stays far below this. */
  explain: { limit: 60, windowSeconds: 10 * 60 },
  /** Fresh Claude explanations per learner (cached ones are free); past it, the rule-based explainer answers. */
  explainClaude: { limit: 30, windowSeconds: 60 * 60 },
  /** Turning daily reminders on or off, or changing their time, per learner: each push subscription is a stored row. */
  reminders: { limit: 30, windowSeconds: 60 * 60 },
  /** Authorised scheduler runs app-wide: four an hour plus retries and manual runs, so a leaked secret can't hammer. */
  cronReminders: { limit: 12, windowSeconds: 60 * 60 },
  // Account emails. Each allowed request can send one email, so the per-address and per-learner limits are what keep
  // the app from being used to flood someone's inbox; the per-IP ones stop one client walking through many addresses.
  // The trade-off, accepted: anyone can spend an address's 3 forgot-password requests and delay its owner's reset by
  // up to an hour. A higher limit would let the form mail-bomb that inbox instead. Sign-up's own confirmation email
  // is covered by signupIp (each sign-up also creates an account), and email change needs the password.
  forgotPasswordEmail: { limit: 3, windowSeconds: 60 * 60 },
  forgotPasswordIp: { limit: 20, windowSeconds: 60 * 60 },
  verifyResend: { limit: 5, windowSeconds: 60 * 60 },
  verifyResendIp: { limit: 20, windowSeconds: 60 * 60 },
  /** Changing the account email: a wrong current password counts too, so the form can't be used to guess it. */
  emailChange: { limit: 5, windowSeconds: 24 * 60 * 60 },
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

/** Key an IPv6 address by its /64 prefix, since one client usually controls a whole /64 and could rotate within it. */
function ipv6Prefix(ip: string): string {
  const [head, tail] = ip.toLowerCase().split("::");
  const front = head ? head.split(":") : [];
  const back = tail ? tail.split(":") : [];
  const groups = ip.includes("::")
    ? [...front, ...Array<string>(Math.max(0, 8 - front.length - back.length)).fill("0"), ...back]
    : front;
  return `${groups
    .slice(0, 4)
    .map((g) => g.replace(/^0+(?=.)/, ""))
    .join(":")}::/64`;
}

/**
 * Client address for limiting only. On Fly.io (`onFly`) it is `Fly-Client-IP`, which the edge sets and
 * which is the only header there a client cannot choose: `x-forwarded-for` entries are client-written, so
 * they are ignored. Elsewhere (dev, tests, other hosts) it is the first `x-forwarded-for` entry, else
 * `x-real-ip`, which a client can forge: only a host that overwrites them makes that safe. Never use the
 * result for anything but a rate key.
 */
export function clientIp(headers: Headers, { onFly = false }: { onFly?: boolean } = {}): string {
  const raw = onFly
    ? headers.get("fly-client-ip")?.trim()
    : headers.get("x-forwarded-for")?.split(",")[0]?.trim() || headers.get("x-real-ip")?.trim();
  const ip = (raw || "unknown").slice(0, 64);
  return ip.includes(":") && !ip.includes(".") ? ipv6Prefix(ip) : ip;
}

/** Per-email login bucket key, normalized the way sign-in normalizes the email. */
export const loginEmailKey = (email: string) => `login:email:${email.trim().toLowerCase()}`;
export const loginIpKey = (ip: string) => `login:ip:${ip}`;
export const signupIpKey = (ip: string) => `signup:ip:${ip}`;
export const generateDraftsKey = (userId: string) => `generate:user:${userId}`;
export const followKey = (userId: string) => `follow:user:${userId}`;
export const friendStreakInviteKey = (userId: string) => `friend-streak:user:${userId}`;
export const userSearchKey = (userId: string) => `search:user:${userId}`;
export const connectionsKey = (userId: string) => `connections:user:${userId}`;
export const usernameChangeKey = (userId: string) => `username:user:${userId}`;
export const placementKey = (userId: string) => `placement:${userId}`;
export const testOutKey = (userId: string, unitId: string) => `testout:${userId}:${unitId}`;
export const profileReportKey = (userId: string) => `report:user:${userId}`;
export const accountDeleteKey = (userId: string) => `account-delete:user:${userId}`;
export const dataExportKey = (userId: string) => `export:user:${userId}`;
export const explainKey = (userId: string) => `explain:user:${userId}`;
export const explainClaudeKey = (userId: string) => `explain-claude:user:${userId}`;
export const explainClaudeAllKey = "explain-claude:all";
export const remindersKey = (userId: string) => `reminders:user:${userId}`;
export const cronRemindersKey = "cron:reminders";
/** Per-address forgot-password bucket, normalized like the login key (account deletion clears it by email). */
export const forgotEmailKey = (email: string) => `forgot:email:${email.trim().toLowerCase()}`;
export const forgotIpKey = (ip: string) => `forgot:ip:${ip}`;
export const verifyResendKey = (userId: string) => `verify:user:${userId}`;
export const verifyResendIpKey = (ip: string) => `verify:ip:${ip}`;
export const emailChangeKey = (userId: string) => `email-change:user:${userId}`;

/** "N minute(s)", rounded up with a one-minute floor. */
export function retryInMinutes(retryAfterSeconds: number): string {
  const minutes = Math.max(1, Math.ceil(retryAfterSeconds / 60));
  return `${minutes} ${minutes === 1 ? "minute" : "minutes"}`;
}

/** The copy shown on the log-in and sign-up forms; the same whether or not the email exists. */
export const limitMessage = (retryAfterSeconds: number) =>
  `Too many attempts. Try again in ${retryInMinutes(retryAfterSeconds)}.`;

/** Purge throttle: true when at least `minIntervalMs` has passed since the last purge (`lastAt`, epoch ms). */
export const shouldPurge = (lastAt: number, nowMs: number, minIntervalMs: number) => nowMs - lastAt >= minIntervalMs;
