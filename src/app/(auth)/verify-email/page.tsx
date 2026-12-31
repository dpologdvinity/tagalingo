/**
 * Confirm an email address, reached from a verification or email-change link (`?token=…`). The page only checks
 * the link; the button uses it. Mail scanners that open every link therefore can't confirm an address, or move an
 * account to a new one, on their own. Sent with `Referrer-Policy: no-referrer` (see `next.config.ts`).
 */
import type { Metadata } from "next";
import Link from "next/link";
import { findValidToken } from "@/server/account-tokens";
import { getCurrentUser } from "@/server/session";
import { ConfirmEmailForm } from "../account-email-forms";

export const metadata: Metadata = { title: "Confirm your email", referrer: "no-referrer" };

export default async function VerifyEmailPage({ searchParams }: PageProps<"/verify-email">) {
  const raw = (await searchParams).token;
  const token = typeof raw === "string" ? raw : "";
  const [found, user] = await Promise.all([findValidToken(token, ["EMAIL_VERIFY", "EMAIL_CHANGE"]), getCurrentUser()]);
  const change = found?.kind === "EMAIL_CHANGE";
  return (
    <div className="space-y-6">
      <h1 className="font-display text-4xl text-ink">{change ? "Confirm your new email" : "Confirm your email"}</h1>
      {found ? (
        <>
          <p className="text-ink-soft">
            {change ? (
              <>
                Your account will use <strong className="text-ink">{found.email}</strong> from now on.
              </>
            ) : (
              <>
                Confirm that <strong className="text-ink">{found.email}</strong> is your address.
              </>
            )}
          </p>
          <ConfirmEmailForm token={token} change={change} signedIn={Boolean(user)} />
        </>
      ) : (
        <div role="alert" className="space-y-2 rounded-2xl bg-gumamela-soft px-4 py-3 text-gumamela-fg">
          <p className="font-bold">This link has expired or was already used.</p>
          <p>
            {user
              ? "You can send yourself a new one from your profile."
              : "Log in and you can send yourself a new one from your profile."}
          </p>
          <p>
            <Link
              href={user ? "/profile" : "/login"}
              className="font-bold underline underline-offset-4 hover:no-underline"
            >
              {user ? "Go to your profile" : "Log in"}
            </Link>
          </p>
        </div>
      )}
    </div>
  );
}
