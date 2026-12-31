"use server";
/**
 * Server actions for account emails: forgot password, reset password, confirm an emailed link, resend the
 * verification email and change the account email. The flows live in `server/account-email.ts`; these validate
 * the form, apply the rate limits and pick the copy. Like every server action they only accept same-origin posts
 * (Next checks the Origin header), which is the app's CSRF protection.
 *
 * Forgot password always gives the same answer, and does its work after the response, so neither the copy nor the
 * timing says whether an address has an account. Email change does the same for the new address.
 */
import bcrypt from "bcryptjs";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { DEMO_ACCOUNT } from "@/lib/demo";
import { passwordSchema } from "@/lib/password";
import {
  RATE_LIMITS,
  emailChangeKey,
  forgotEmailKey,
  forgotIpKey,
  limitMessage,
  verifyResendIpKey,
  verifyResendKey,
} from "@/lib/rate-limit";
import {
  confirmEmail,
  requestEmailChange,
  requestPasswordReset,
  resetPassword,
  sendVerificationEmail,
  type ConfirmResult,
} from "@/server/account-email";
import { afterResponse } from "@/server/after-response";
import { requestClientIp } from "@/server/client-ip";
import { emailDeliverable } from "@/server/email";
import { consume } from "@/server/rate-limit-db";
import { getCurrentUser } from "@/server/session";

const emailSchema = z.string().trim().toLowerCase().pipe(z.email("Enter a valid email address."));

export type ForgotPasswordState = { error?: string; sent?: boolean; email?: string } | undefined;

export async function forgotPasswordAction(_: ForgotPasswordState, form: FormData): Promise<ForgotPasswordState> {
  const raw = String(form.get("email") ?? "");
  const parsed = emailSchema.safeParse(raw);
  if (!parsed.success) return { error: parsed.error.issues[0]!.message, email: raw };
  const email = parsed.data;

  const [byIp, byEmail] = await Promise.all([
    consume(forgotIpKey(await requestClientIp()), RATE_LIMITS.forgotPasswordIp),
    consume(forgotEmailKey(email), RATE_LIMITS.forgotPasswordEmail),
  ]);
  if (!byIp.allowed || !byEmail.allowed) {
    return { error: limitMessage(Math.max(byIp.retryAfterSeconds, byEmail.retryAfterSeconds)), email };
  }
  afterResponse("password reset request", () => requestPasswordReset(email));
  return { sent: true };
}

export type ResetPasswordState = { error?: string; expired?: boolean } | undefined;

export async function resetPasswordAction(_: ResetPasswordState, form: FormData): Promise<ResetPasswordState> {
  const parsed = passwordSchema.safeParse(String(form.get("password") ?? ""));
  if (!parsed.success) return { error: parsed.error.issues[0]!.message };
  const result = await resetPassword(String(form.get("token") ?? ""), parsed.data);
  if (result === "invalid") {
    return { expired: true, error: "This link has expired or was already used. Ask for a new one." };
  }
  // Every session just ended; logging in with the new password lets the browser's password manager save it.
  redirect("/login?reset=1");
}

export type ConfirmEmailState = { result: ConfirmResult } | undefined;

export async function confirmEmailAction(_: ConfirmEmailState, form: FormData): Promise<ConfirmEmailState> {
  // No revalidatePath: re-rendering this page would find the link used and replace the success message. App pages
  // render per request, so the banner is gone on the next one anyway.
  return { result: await confirmEmail(String(form.get("token") ?? "")) };
}

export type ResendState = { ok: boolean; message: string } | undefined;

export async function resendVerificationAction(): Promise<ResendState> {
  const user = await getCurrentUser();
  if (!user) return { ok: false, message: "Your session has ended. Log in again." };
  const [byUser, byIp] = await Promise.all([
    consume(verifyResendKey(user.id), RATE_LIMITS.verifyResend),
    consume(verifyResendIpKey(await requestClientIp()), RATE_LIMITS.verifyResendIp),
  ]);
  if (!byUser.allowed || !byIp.allowed) {
    return { ok: false, message: limitMessage(Math.max(byUser.retryAfterSeconds, byIp.retryAfterSeconds)) };
  }
  switch (await sendVerificationEmail(user.id)) {
    case "sent":
      return { ok: true, message: `We sent a new link to ${user.email}. It works for 24 hours.` };
    case "verified":
      revalidatePath("/", "layout");
      return { ok: true, message: "Your email is already confirmed." };
    case "unavailable":
      return { ok: false, message: "We can’t send email from this site yet." };
    case "failed":
      return { ok: false, message: "We couldn’t send it just now. Try again in a few minutes." };
  }
}

export type ChangeEmailState = { error?: string; sent?: string; fields?: { email: string } } | undefined;

export async function changeEmailAction(_: ChangeEmailState, form: FormData): Promise<ChangeEmailState> {
  const user = await getCurrentUser();
  if (!user) return { error: "Your session has ended. Log in again." };
  if (user.email === DEMO_ACCOUNT.email) return { error: "The shared demo account’s email can’t be changed." };
  if (!emailDeliverable()) return { error: "We can’t send email from this site yet, so the address can’t change." };
  const raw = String(form.get("email") ?? "");
  const fields = { email: raw };
  // Counted before the password check, so the form can't be used to guess the password.
  const limit = await consume(emailChangeKey(user.id), RATE_LIMITS.emailChange);
  if (!limit.allowed) return { error: limitMessage(limit.retryAfterSeconds), fields };

  const parsed = emailSchema.safeParse(raw);
  if (!parsed.success) return { error: parsed.error.issues[0]!.message, fields };
  const newEmail = parsed.data;
  if (newEmail === user.email) return { error: "That’s already your email address.", fields };
  const password = String(form.get("password") ?? "").slice(0, 200);
  if (!password || !(await bcrypt.compare(password, user.passwordHash))) {
    return { error: "That password isn’t right.", fields };
  }
  // After the response, so the reply takes as long whether or not another account has the address.
  afterResponse("email change request", () => requestEmailChange(user, newEmail));
  return { sent: newEmail };
}
