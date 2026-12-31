"use client";
/**
 * The profile's email card: the address, whether it is confirmed (with "Resend" if not), and a disclosure to change
 * it. A change needs the current password and only happens when the learner opens the link sent to the new address;
 * the answer is the same whether or not another account has that address. Without email delivery the card only
 * shows the address, since neither confirming nor changing it could finish.
 */
import { useActionState } from "react";
import { useFormStatus } from "react-dom";
import { changeEmailAction, resendVerificationAction } from "@/app/actions/account-email";
import { Button } from "@/components/ui";

const input =
  "w-full rounded-2xl border-2 border-line bg-surface px-4 py-3 text-base outline-none focus:border-lagoon-bright";

function Pending({ idle, busy, variant }: { idle: string; busy: string; variant?: "primary" | "ghost" }) {
  const { pending } = useFormStatus();
  return (
    <Button type="submit" variant={variant} disabled={pending}>
      {pending ? busy : idle}
    </Button>
  );
}

export function EmailSettings({
  email,
  verified,
  deliverable,
  isDemo,
}: {
  email: string;
  verified: boolean;
  deliverable: boolean;
  isDemo: boolean;
}) {
  const [resend, resendAction] = useActionState(resendVerificationAction, undefined);
  const [change, changeAction] = useActionState(changeEmailAction, undefined);
  return (
    <div className="space-y-4">
      <p>
        <span className="font-bold [overflow-wrap:anywhere]">{email}</span>
        {deliverable && !isDemo && (
          <span className="ml-2 text-ink-soft">{verified ? "· Confirmed" : "· Not confirmed yet"}</span>
        )}
      </p>
      {deliverable && !isDemo && !verified && (
        <form action={resendAction} className="flex flex-wrap items-center gap-3">
          <Pending idle="Send confirmation email" busy="Sending…" variant="ghost" />
          <span role="status" className={resend?.ok === false ? "font-bold text-gumamela-fg" : ""}>
            {resend?.message}
          </span>
        </form>
      )}
      {isDemo ? (
        <p className="text-ink-soft">The shared demo account’s email can’t be changed.</p>
      ) : (
        deliverable && (
          <details className="rounded-2xl border-2 border-line px-4 py-3">
            <summary className="cursor-pointer font-bold">Change email</summary>
            {change?.sent ? (
              <p role="status" className="mt-3">
                We sent a link to <strong className="[overflow-wrap:anywhere]">{change.sent}</strong>. Your email
                changes when you open it; it works for 24 hours.
              </p>
            ) : (
              <form action={changeAction} className="mt-3 space-y-3">
                <label className="block">
                  <span className="mb-1 block font-bold">New email</span>
                  <input
                    name="email"
                    type="email"
                    autoComplete="email"
                    required
                    defaultValue={change?.fields?.email}
                    className={input}
                  />
                </label>
                <label className="block">
                  <span className="mb-1 block font-bold">Current password</span>
                  <input name="password" type="password" autoComplete="current-password" required className={input} />
                </label>
                <div className="flex flex-wrap items-center gap-4">
                  <Pending idle="Send confirmation link" busy="Sending…" />
                  <p role="alert" className="font-bold text-gumamela-fg">
                    {change?.error}
                  </p>
                </div>
              </form>
            )}
          </details>
        )
      )}
    </div>
  );
}
