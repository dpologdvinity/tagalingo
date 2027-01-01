/**
 * Reset password, reached from the emailed link (`?token=…`). The link is checked, not used, when the page loads,
 * so an expired one says so before the learner types a password; it is used only when the form is sent.
 * `next.config.ts` sends `Referrer-Policy: no-referrer` here so the token never leaves in a Referer header.
 */
import type { Metadata } from "next";
import { findValidToken } from "@/server/account-tokens";
import { ExpiredLink, ResetPasswordForm } from "../account-email-forms";

export const metadata: Metadata = { title: "Choose a new password", referrer: "no-referrer" };

export default async function ResetPasswordPage({ searchParams }: PageProps<"/reset-password">) {
  const raw = (await searchParams).token;
  const token = typeof raw === "string" ? raw : "";
  const found = await findValidToken(token, ["PASSWORD_RESET"]);
  return (
    <div className="space-y-6">
      <h1 className="font-display text-4xl text-ink">Choose a new password</h1>
      {found ? <ResetPasswordForm token={token} email={found.email} /> : <ExpiredLink />}
    </div>
  );
}
