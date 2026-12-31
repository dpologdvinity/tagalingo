import "server-only";
/**
 * Credentials check behind the Auth.js `authorize` callback, kept separate from `src/auth.ts` so it can
 * be tested without Next's request context.
 *
 * Every attempt counts against the client IP. Per email the attempt counts too, but the bucket is
 * cleared on success, so only failures accumulate. The limited path throws before touching the user
 * table or bcrypt and carries the same copy whether or not the email exists, so limiting reveals
 * nothing about accounts. The public demo account skips the per-email bucket: its password is public,
 * so there is nothing to brute-force, and anyone could otherwise lock the "Try the demo" button for
 * everyone with ten bad attempts.
 */
import bcrypt from "bcryptjs";
import { CredentialsSignin } from "next-auth";
import { z } from "zod";
import { db } from "@/lib/db";
import { DEMO_ACCOUNT } from "@/lib/demo";
import { RATE_LIMITS, loginEmailKey, loginIpKey } from "@/lib/rate-limit";
import { consume, resetBucket } from "./rate-limit-db";

export const RATE_LIMITED_PREFIX = "rate_limited:";

const credentialsSchema = z.object({
  email: z.string().trim().toLowerCase().pipe(z.email()),
  password: z.string().min(1).max(200),
});

/** Real hash of a throwaway string, compared against when the email is unknown (timing parity). */
const DUMMY_HASH = bcrypt.hashSync("tagalingo-no-such-user", 10);

export class InvalidLogin extends CredentialsSignin {
  code = "invalid_credentials";
}

/** Thrown when a login is rate limited; `code` carries the seconds to wait, e.g. "rate_limited:540". */
export class LoginRateLimited extends CredentialsSignin {
  constructor(retryAfterSeconds: number) {
    super();
    this.code = `${RATE_LIMITED_PREFIX}${retryAfterSeconds}`;
  }
}

export async function authorizeCredentials(raw: unknown, ip: string) {
  const parsed = credentialsSchema.safeParse(raw);
  if (!parsed.success) throw new InvalidLogin();
  const { email, password } = parsed.data;

  const limitEmail = email !== DEMO_ACCOUNT.email;
  const emailKey = loginEmailKey(email);
  const [byIp, byEmail] = await Promise.all([
    consume(loginIpKey(ip), RATE_LIMITS.loginIp),
    limitEmail ? consume(emailKey, RATE_LIMITS.loginEmail) : null,
  ]);
  if (!byIp.allowed || (byEmail && !byEmail.allowed)) {
    throw new LoginRateLimited(Math.max(byIp.retryAfterSeconds, byEmail?.retryAfterSeconds ?? 0));
  }

  const user = await db.user.findUnique({ where: { email } });
  // Compare even when the user doesn't exist to keep timing similar.
  const ok = await bcrypt.compare(password, user?.passwordHash ?? DUMMY_HASH);
  if (!user || !ok) throw new InvalidLogin();
  if (limitEmail) await resetBucket(emailKey);
  return { id: user.id, name: user.name, email: user.email, sv: user.sessionVersion };
}
