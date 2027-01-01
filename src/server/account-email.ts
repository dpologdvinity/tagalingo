import "server-only";
/**
 * Password reset, email verification and email change: the flows behind `app/actions/account-email.ts`.
 *
 * Nothing here reveals whether an address has an account. `requestPasswordReset` returns nothing, and the action
 * runs it after the response has gone (see `afterResponse`), so even timing can't tell a known address from an
 * unknown one; an unknown address still costs a token's worth of work. The shared demo account never gets mail:
 * its address isn't a real inbox, and resetting its public password would lock every visitor out of the demo.
 *
 * A reset bumps `User.sessionVersion`, which signs out every session made before it (see `server/session.ts`).
 * Following a reset or verification link proves the learner reads that inbox, so both set `emailVerified`.
 */
import bcrypt from "bcryptjs";
import { db } from "@/lib/db";
import { createToken } from "@/lib/account-token";
import { DEMO_ACCOUNT } from "@/lib/demo";
import {
  emailChangeEmail,
  emailChangeRequestedNotice,
  emailChangedNotice,
  passwordResetEmail,
  verifyEmail,
} from "@/lib/email/messages";
import { loginEmailKey } from "@/lib/rate-limit";
import { Prisma } from "@/generated/prisma/client";
import { claimToken, findValidToken, issueToken } from "./account-tokens";
import { emailDeliverable, emailEnabled, emailLink, sendEmail } from "./email";
import { getEnv } from "@/lib/env";
import { resetBucket } from "./rate-limit-db";

const isDemo = (email: string) => email === DEMO_ACCOUNT.email;

/** Email a reset link if `email` (already normalized) belongs to an account. Says nothing either way. */
export async function requestPasswordReset(email: string, now: Date = new Date()): Promise<void> {
  if (!emailEnabled()) {
    console.warn("[email] a password reset was requested, but no email provider is configured; nothing was sent");
    return;
  }
  const user = await db.user.findUnique({ where: { email }, select: { id: true, name: true, email: true } });
  if (!user || isDemo(user.email)) {
    createToken(); // the same token work as a real request, so the server's own load doesn't differ either
    return;
  }
  const token = await issueToken(user.id, "PASSWORD_RESET", user.email, now);
  await sendEmail(
    passwordResetEmail({ to: user.email, name: user.name, link: emailLink("/reset-password", token) }),
    "password reset",
  );
}

/**
 * Set a new password (already validated against `lib/password`) with a reset link. Signs out every session, revokes
 * every other emailed link (a pending email change included), marks the address verified and clears the address's
 * failed-login count, so a locked-out learner can log in at once.
 */
export async function resetPassword(raw: string, password: string, now: Date = new Date()): Promise<"ok" | "invalid"> {
  const token = await findValidToken(raw, ["PASSWORD_RESET"], now);
  if (!token) return "invalid";
  const passwordHash = await bcrypt.hash(password, 10);
  const ok = await db.$transaction(async (tx) => {
    if (!(await claimToken(tx, token.id))) return false;
    const { count } = await tx.user.updateMany({
      where: { id: token.userId, email: token.email },
      data: { passwordHash, sessionVersion: { increment: 1 } },
    });
    if (count !== 1) return false;
    await tx.user.updateMany({ where: { id: token.userId, emailVerified: null }, data: { emailVerified: now } });
    // Every other link dies too. A pending email change may have been asked for by whoever had the old password;
    // left alive it would hand them the account (and its future reset emails) after the learner took it back.
    await tx.accountToken.deleteMany({ where: { userId: token.userId } });
    return true;
  });
  if (!ok) return "invalid";
  await resetBucket(loginEmailKey(token.email));
  return "ok";
}

export type VerificationSend = "sent" | "verified" | "unavailable" | "failed";

/** Email the learner a link that confirms their current address, unless it is already confirmed or email is off. */
export async function sendVerificationEmail(userId: string, now: Date = new Date()): Promise<VerificationSend> {
  const user = await db.user.findUnique({ where: { id: userId } });
  if (!user || isDemo(user.email) || !emailDeliverable()) return "unavailable";
  if (user.emailVerified) return "verified";
  const token = await issueToken(user.id, "EMAIL_VERIFY", user.email, now);
  const sent = await sendEmail(
    verifyEmail({ to: user.email, name: user.name, link: emailLink("/verify-email", token) }),
    "verification",
  );
  return sent ? "sent" : "failed";
}

/**
 * Email `newEmail` (normalized, and the learner's password already checked) a link that moves the account to it.
 * The account keeps its address until the link is opened. An address another account uses gets nothing, and the
 * learner is told the same as for a free one, so the form can't be used to find out who has an account.
 *
 * The current address is warned straight away, either way: someone holding the password could be moving the
 * account to themselves, and a password reset from that warning revokes the change link (see `resetPassword`).
 */
export async function requestEmailChange(
  user: { id: string; name: string; email: string },
  newEmail: string,
  now: Date = new Date(),
): Promise<void> {
  if (!emailDeliverable()) return;
  await sendEmail(
    emailChangeRequestedNotice({ to: user.email, name: user.name, newEmail, appUrl: getEnv().EMAIL.appUrl ?? "" }),
    "email-change warning",
  );
  if (await db.user.findUnique({ where: { email: newEmail }, select: { id: true } })) {
    createToken();
    return;
  }
  const token = await issueToken(user.id, "EMAIL_CHANGE", newEmail, now);
  await sendEmail(
    emailChangeEmail({ to: newEmail, name: user.name, link: emailLink("/verify-email", token) }),
    "email change",
  );
}

export type ConfirmResult = "verified" | "changed" | "taken" | "invalid";

/** Use a verification or email-change link. A change also deletes every other link and tells the old address. */
export async function confirmEmail(raw: string, now: Date = new Date()): Promise<ConfirmResult> {
  const token = await findValidToken(raw, ["EMAIL_VERIFY", "EMAIL_CHANGE"], now);
  if (!token) return "invalid";

  if (token.kind === "EMAIL_VERIFY") {
    const ok = await db.$transaction(async (tx) => {
      if (!(await claimToken(tx, token.id))) return false;
      const { count } = await tx.user.updateMany({
        where: { id: token.userId, email: token.email },
        data: { emailVerified: now },
      });
      return count === 1;
    });
    return ok ? "verified" : "invalid";
  }

  const oldEmail = token.user.email;
  try {
    const ok = await db.$transaction(async (tx) => {
      if (!(await claimToken(tx, token.id))) return false;
      await tx.user.update({ where: { id: token.userId }, data: { email: token.email, emailVerified: now } });
      // Reset and verification links went to the old address; they die with it.
      await tx.accountToken.deleteMany({ where: { userId: token.userId } });
      return true;
    });
    if (!ok) return "invalid";
  } catch (e) {
    // Someone signed up with the address after the link went out: the unique index refuses the change.
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") return "taken";
    throw e;
  }
  const appUrl = getEnv().EMAIL.appUrl ?? "";
  await sendEmail(
    emailChangedNotice({ to: oldEmail, name: token.user.name, newEmail: token.email, appUrl }),
    "email-changed notice",
  );
  return "changed";
}
