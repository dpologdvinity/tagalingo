"use server";
/**
 * Sign-up, sign-in, demo sign-in and sign-out server actions. Sign-up also sends the verification email, after
 * the response so a slow mail provider never holds up the first lesson.
 */
import bcrypt from "bcryptjs";
import { AuthError } from "next-auth";
import { z } from "zod";
import { signIn, signOut } from "@/auth";
import { RATE_LIMITED_PREFIX } from "@/server/credentials";
import { requestClientIp } from "@/server/client-ip";
import { db } from "@/lib/db";
import { Prisma } from "@/generated/prisma/client";
import { DEMO_ACCOUNT } from "@/lib/demo";
import { passwordSchema } from "@/lib/password";
import { RATE_LIMITS, limitMessage, signupIpKey } from "@/lib/rate-limit";
import { consume } from "@/server/rate-limit-db";
import { containsBlocked } from "@/lib/social/blocklist";
import { isUsernameTaken, pickAvailableUsername } from "@/server/social";
import { sendVerificationEmail } from "@/server/account-email";
import { afterResponse } from "@/server/after-response";

export type AuthFormState = { error?: string; fields?: Record<string, string> } | undefined;

async function signInOrError(email: string, password: string, redirectTo = "/learn"): Promise<AuthFormState> {
  try {
    await signIn("credentials", { email, password, redirectTo });
  } catch (e) {
    // signIn throws a redirect on success; only AuthErrors mean "wrong credentials".
    if (e instanceof AuthError) {
      const code = (e as AuthError & { code?: string }).code ?? "";
      if (code.startsWith(RATE_LIMITED_PREFIX))
        return { error: limitMessage(Number(code.slice(RATE_LIMITED_PREFIX.length)) || 60) };
    }
    if (e instanceof AuthError) return { error: "That email and password don't match an account." };
    throw e;
  }
}

export async function loginAction(_: AuthFormState, form: FormData): Promise<AuthFormState> {
  const email = String(form.get("email") ?? "")
    .trim()
    .toLowerCase();
  const password = String(form.get("password") ?? "");
  if (!email || !password) return { error: "Enter your email and password.", fields: { email } };
  return { ...(await signInOrError(email, password)), fields: { email } };
}

export async function demoLoginAction(): Promise<AuthFormState> {
  return signInOrError(DEMO_ACCOUNT.email, DEMO_ACCOUNT.password);
}

const signupSchema = z.object({
  name: z
    .string()
    .trim()
    .min(1, "Tell us what to call you.")
    .max(40, "Keep your name under 40 characters.")
    .refine((n) => !containsBlocked(n), "That name isn’t allowed. Please pick another."),
  email: z.string().trim().toLowerCase().pipe(z.email("Enter a valid email address.")),
  password: passwordSchema,
  timezone: z.string().max(64).optional(),
});

function validTimezone(tz: string | undefined) {
  if (!tz) return "UTC";
  try {
    new Intl.DateTimeFormat("en", { timeZone: tz });
    return tz;
  } catch {
    return "UTC";
  }
}

export async function signupAction(_: AuthFormState, form: FormData): Promise<AuthFormState> {
  const raw = Object.fromEntries(["name", "email", "password", "timezone"].map((k) => [k, String(form.get(k) ?? "")]));
  const fields = { name: raw.name, email: raw.email };
  const parsed = signupSchema.safeParse(raw);
  if (!parsed.success) return { error: parsed.error.issues[0].message, fields };

  // Counted after validation so typos don't burn the allowance; before the duplicate check so
  // probing for existing emails is limited too.
  const limit = await consume(signupIpKey(await requestClientIp()), RATE_LIMITS.signupIp);
  if (!limit.allowed) return { error: limitMessage(limit.retryAfterSeconds), fields };

  const { name, email, password, timezone } = parsed.data;
  if (await db.user.findUnique({ where: { email } })) {
    return { error: "An account with that email already exists. Log in instead.", fields };
  }
  const passwordHash = await bcrypt.hash(password, 10);
  // The public handle comes from the name plus digits; two sign-ups drawing the same one is rare, so retry.
  let userId: string;
  for (let attempt = 0; ; attempt++) {
    try {
      ({ id: userId } = await db.user.create({
        data: {
          name,
          email,
          passwordHash,
          timezone: validTimezone(timezone),
          avatarHue: Math.floor(Math.random() * 360),
          username: await pickAvailableUsername(name),
        },
        select: { id: true },
      }));
      break;
    } catch (e) {
      if (isUsernameTaken(e) && attempt < 3) continue;
      // Two sign-ups racing for the same email: the unique index wins, report it like the check above.
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002" && !isUsernameTaken(e)) {
        return { error: "An account with that email already exists. Log in instead.", fields };
      }
      throw e;
    }
  }
  afterResponse("verification email", () => sendVerificationEmail(userId));
  // A new learner starts with onboarding (the path would send them there anyway).
  return signInOrError(email, password, "/onboarding");
}

export async function logoutAction() {
  await signOut({ redirectTo: "/" });
}
