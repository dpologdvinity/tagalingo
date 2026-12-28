"use client";
/** "Delete account": a disclosure that explains what goes, then a typed confirmation before the red button works. */
import { useActionState, useState } from "react";
import { useFormStatus } from "react-dom";
import { deleteAccountAction } from "@/app/actions/account";
import { confirmsDeletion } from "@/lib/account";
import { Button } from "@/components/ui";

function Confirm({ ready }: { ready: boolean }) {
  const { pending } = useFormStatus();
  return (
    <Button type="submit" variant="danger" disabled={!ready || pending}>
      {pending ? "Deleting…" : "Delete my account for good"}
    </Button>
  );
}

export function DeleteAccountForm({ email, isDemo }: { email: string; isDemo: boolean }) {
  const [state, action] = useActionState(deleteAccountAction, undefined);
  const [typed, setTyped] = useState("");
  if (isDemo)
    return (
      <p className="text-ink-soft">The shared demo account can’t be deleted. Sign up to get an account of your own.</p>
    );
  return (
    <details className="rounded-2xl border-2 border-line px-4 py-3">
      <summary className="cursor-pointer font-bold text-gumamela-fg">Delete account</summary>
      <form action={action} className="mt-3 space-y-3">
        <p>
          This permanently deletes your account and everything in it: progress, streak, XP, gems, achievements, follows
          and your place in the league. It can’t be undone. Download your data first if you want a copy.
        </p>
        <label className="block">
          <span className="mb-1 block font-bold">Type DELETE, or your email ({email}), to confirm</span>
          <input
            name="confirm"
            value={typed}
            onChange={(e) => setTyped(e.target.value)}
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
            className="w-full rounded-2xl border-2 border-line bg-surface px-4 py-3 outline-none focus:border-lagoon-bright"
          />
        </label>
        <div className="flex flex-wrap items-center gap-4">
          <Confirm ready={confirmsDeletion(typed, email)} />
          <p role="alert" className="font-bold text-gumamela-fg">
            {state?.error}
          </p>
        </div>
      </form>
    </details>
  );
}
