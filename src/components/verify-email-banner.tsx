"use client";
/**
 * The banner an unverified learner sees above every app page: learning works without a confirmed email (low
 * friction, as on Duolingo), but password reset needs one. "Resend" posts to a server action; the close button
 * sets the dismissal cookie and hides the banner for a week. The layout leaves it out when email can't be sent.
 */
import { useActionState, useState } from "react";
import { useFormStatus } from "react-dom";
import { resendVerificationAction } from "@/app/actions/account-email";
import { VERIFY_BANNER_COOKIE, VERIFY_BANNER_DISMISS_SECONDS } from "@/lib/email/verify-banner";

function ResendButton() {
  const { pending } = useFormStatus();
  return (
    <button
      type="submit"
      disabled={pending}
      className="font-bold text-lagoon-fg underline underline-offset-4 hover:no-underline disabled:opacity-60"
    >
      {pending ? "Sending…" : "Resend email"}
    </button>
  );
}

export function VerifyEmailBanner({ email }: { email: string }) {
  const [state, action] = useActionState(resendVerificationAction, undefined);
  const [dismissed, setDismissed] = useState(false);
  if (dismissed) return null;
  const dismiss = () => {
    document.cookie = `${VERIFY_BANNER_COOKIE}=1; Max-Age=${VERIFY_BANNER_DISMISS_SECONDS}; Path=/; SameSite=Lax`;
    setDismissed(true);
  };
  return (
    <section
      aria-label="Confirm your email"
      className="mb-4 flex items-start gap-3 rounded-2xl border-2 border-mango bg-mango-soft px-4 py-3 text-ink"
    >
      <div className="min-w-0 flex-1 space-y-1">
        {/* Not "we sent you a link": learners who signed up before confirmation existed never got one. */}
        <p>
          <strong>Confirm your email.</strong> Open our confirmation link for{" "}
          <span className="[overflow-wrap:anywhere]">{email}</span> so you can get back in if you ever forget your
          password.
        </p>
        <form action={action} className="flex flex-wrap items-center gap-x-3">
          <span>Not in your inbox?</span>
          <ResendButton />
          <span role="status" className={state?.ok === false ? "font-bold text-gumamela-fg" : ""}>
            {state?.message}
          </span>
        </form>
      </div>
      <button
        type="button"
        onClick={dismiss}
        aria-label="Dismiss"
        className="-m-1 grid size-9 shrink-0 place-items-center rounded-full text-xl leading-none hover:bg-mango/40"
      >
        <span aria-hidden>×</span>
      </button>
    </section>
  );
}
