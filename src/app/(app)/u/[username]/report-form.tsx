"use client";
/** "Report profile": a disclosure with the reasons a learner can give; the report goes to the owner. */
import { useActionState } from "react";
import { reportProfileAction } from "@/app/actions/social";
import { Button } from "@/components/ui";
import { REPORT_REASONS } from "@/lib/social/reasons";

export function ReportForm({ username }: { username: string }) {
  const [state, action, pending] = useActionState(reportProfileAction, undefined);
  return (
    <details className="rounded-2xl border-2 border-line px-4 py-3">
      <summary className="cursor-pointer font-bold text-ink-soft">Report profile</summary>
      {state?.ok ? (
        <p role="status" className="mt-3 font-bold text-lagoon-fg">
          Thanks. We’ll take a look.
        </p>
      ) : (
        <form action={action} className="mt-3 space-y-3">
          <input type="hidden" name="username" value={username} />
          <fieldset className="space-y-2">
            <legend className="font-bold">What’s wrong?</legend>
            {REPORT_REASONS.map((reason, i) => (
              <label key={reason} className="flex items-center gap-2">
                <input type="radio" name="reason" value={reason} defaultChecked={i === 0} className="accent-lagoon" />
                {reason}
              </label>
            ))}
          </fieldset>
          <Button type="submit" variant="secondary" disabled={pending}>
            {pending ? "Sending…" : "Send report"}
          </Button>
          <p role="alert" className="font-bold text-gumamela-fg">
            {state && !state.ok ? state.error : ""}
          </p>
        </form>
      )}
    </details>
  );
}
