/**
 * Auth.js (v5) setup: email + password via the Credentials provider, JWT sessions.
 *
 * Passwords are hashed with bcrypt. A demo account (seeded) lets anyone try the app with one
 * click from the login page.
 */
import NextAuth, { CredentialsSignin } from "next-auth";
import Credentials from "next-auth/providers/credentials";
import bcrypt from "bcryptjs";
import { z } from "zod";
import { authConfig } from "./auth.config";
import { headers } from "next/headers";
import { db } from "@/lib/db";
import { RATE_LIMITS, clientIp, loginEmailKey, loginIpKey } from "@/lib/rate-limit";
import { consume, resetBucket } from "@/server/rate-limit-db";

const credentialsSchema = z.object({
  email: z.string().trim().toLowerCase().pipe(z.email()),
  password: z.string().min(1).max(200),
});

/** Real hash of a throwaway string, compared against when the email is unknown (timing parity). */
const DUMMY_HASH = bcrypt.hashSync("tagalingo-no-such-user", 10);

class InvalidLogin extends CredentialsSignin {
  code = "invalid_credentials";
}

export const RATE_LIMITED_PREFIX = "rate_limited:";

/** Thrown when a login is rate limited; `code` carries the seconds to wait, e.g. "rate_limited:540". */
class LoginRateLimited extends CredentialsSignin {
  constructor(retryAfterSeconds: number) {
    super();
    this.code = `${RATE_LIMITED_PREFIX}${retryAfterSeconds}`;
  }
}

export const { handlers, auth, signIn, signOut } = NextAuth({
  ...authConfig,
  providers: [
    Credentials({
      credentials: { email: { label: "Email" }, password: { label: "Password", type: "password" } },
      async authorize(raw) {
        const parsed = credentialsSchema.safeParse(raw);
        if (!parsed.success) throw new InvalidLogin();
        // Every attempt counts against the client IP; per email the attempt counts too but the
        // bucket is cleared on success, so only failures accumulate. Same error whether or not
        // the email exists, so limiting reveals nothing about accounts.
        const ip = clientIp(await headers());
        const emailKey = loginEmailKey(parsed.data.email);
        const [byIp, byEmail] = await Promise.all([
          consume(loginIpKey(ip), RATE_LIMITS.loginIp),
          consume(emailKey, RATE_LIMITS.loginEmail),
        ]);
        if (!byIp.allowed || !byEmail.allowed) {
          throw new LoginRateLimited(Math.max(byIp.retryAfterSeconds, byEmail.retryAfterSeconds));
        }
        const user = await db.user.findUnique({ where: { email: parsed.data.email } });
        // Compare even when the user doesn't exist to keep timing similar.
        const ok = await bcrypt.compare(parsed.data.password, user?.passwordHash ?? DUMMY_HASH);
        if (!user || !ok) throw new InvalidLogin();
        await resetBucket(emailKey);
        return { id: user.id, name: user.name, email: user.email };
      },
    }),
  ],
});
