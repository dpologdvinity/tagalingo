"use client";
/**
 * Forgot-password, reset-password and confirm-email forms. Like the log-in forms they post to server actions via
 * useActionState, so they work before JavaScript loads. The token travels in a hidden field, never in a fetch URL.
 * The 8-character minimum is written out, as on the sign-up form: importing `lib/password` would ship zod to the
 * browser. The server checks the real rule.
 */
import Link from "next/link";
import { useActionState, useEffect } from "react";
import {
  confirmEmailAction,
  forgotPasswordAction,
  resetPasswordAction,
  type ConfirmEmailState,
} from "@/app/actions/account-email";
import { ErrorBanner, Submit, input } from "./auth-forms";

/**
 * Drop `?token=…` from the address bar and history once the page has it: the token is in the form's hidden field,
 * and a link left in history (or a shared screenshot of the URL) shouldn't still work.
 */
function useStripTokenFromUrl() {
  useEffect(() => {
    window.history.replaceState(window.history.state, "", window.location.pathname);
  }, []);
}

const notice = "rounded-2xl border-2 border-lagoon-bright bg-lagoon-soft px-4 py-3 text-ink";
const link = "font-bold text-lagoon-fg underline underline-offset-4 hover:no-underline";

export function ForgotPasswordForm() {
  const [state, action] = useActionState(forgotPasswordAction, undefined);
  if (state?.sent) {
    // The same words whether or not the address has an account.
    return (
      <div role="status" className={`${notice} space-y-2`}>
        <p className="font-bold">Check your email.</p>
        <p>
          If an account uses that address, we’ve sent it a link to choose a new password. The link works for 1 hour. If
          it doesn’t arrive in a few minutes, check your spam folder.
        </p>
      </div>
    );
  }
  return (
    <form action={action} className="space-y-4">
      <ErrorBanner state={state} />
      <label className="block">
        <span className="mb-1 block font-bold">Email</span>
        <input name="email" type="email" autoComplete="email" required defaultValue={state?.email} className={input} />
      </label>
      <Submit>Send me a link</Submit>
    </form>
  );
}

export function ResetPasswordForm({ token, email }: { token: string; email: string }) {
  const [state, action] = useActionState(resetPasswordAction, undefined);
  useStripTokenFromUrl();
  if (state?.expired) return <ExpiredLink />;
  return (
    <form action={action} className="space-y-4">
      <ErrorBanner state={state} />
      <input type="hidden" name="token" value={token} />
      {/* For password managers, which pair the new password with this account; `hidden` keeps it out of view and focus. */}
      <input type="email" name="username" autoComplete="username" value={email} readOnly hidden />
      <label className="block">
        <span className="mb-1 block font-bold">New password</span>
        <input
          name="password"
          type="password"
          autoComplete="new-password"
          required
          minLength={8}
          aria-describedby="password-rule"
          className={input}
        />
        <span id="password-rule" className="mt-1 block text-sm text-ink-soft">
          At least 8 characters. Every device you’re logged in on will be logged out.
        </span>
      </label>
      <Submit>Set new password</Submit>
    </form>
  );
}

/** A reset link that no longer works: say so, and offer a new one. */
export function ExpiredLink() {
  return (
    <div role="alert" className="space-y-3 rounded-2xl bg-gumamela-soft px-4 py-3 text-gumamela-fg">
      <p className="font-bold">This link has expired or was already used.</p>
      <p>
        <Link href="/forgot-password" className="font-bold underline underline-offset-4 hover:no-underline">
          Ask for a new link
        </Link>
      </p>
    </div>
  );
}

const CONFIRMED: Record<Exclude<NonNullable<ConfirmEmailState>["result"], "invalid" | "taken">, string> = {
  verified: "Your email is confirmed. Salamat!",
  changed: "Your email is changed. Log in with the new address from now on.",
};

export function ConfirmEmailForm({ token, change, signedIn }: { token: string; change: boolean; signedIn: boolean }) {
  const [state, action] = useActionState(confirmEmailAction, undefined);
  useStripTokenFromUrl();
  const next = signedIn ? (
    <Link href="/learn" className={link}>
      Back to learning
    </Link>
  ) : (
    <Link href="/login" className={link}>
      Log in
    </Link>
  );
  if (state?.result === "verified" || state?.result === "changed") {
    return (
      <div role="status" className={`${notice} space-y-2`}>
        <p className="font-bold">{CONFIRMED[state.result]}</p>
        <p>{next}</p>
      </div>
    );
  }
  if (state?.result === "taken" || state?.result === "invalid") {
    return (
      <div role="alert" className="space-y-2 rounded-2xl bg-gumamela-soft px-4 py-3 text-gumamela-fg">
        <p className="font-bold">
          {state.result === "taken"
            ? "Another account now uses that address, so your email wasn’t changed."
            : "This link has expired or was already used."}
        </p>
        <p>{next}</p>
      </div>
    );
  }
  return (
    <form action={action} className="space-y-4">
      <input type="hidden" name="token" value={token} />
      <Submit>{change ? "Confirm my new email" : "Confirm my email"}</Submit>
    </form>
  );
}
