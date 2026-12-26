"use client";
/**
 * Claim button for one finished daily quest. A plain form bound to `claimQuestAction`, so it works
 * without JavaScript; `useActionState` adds the pending state and shows the outcome in a status region.
 */
import { useActionState } from "react";
import { claimQuestAction, type RewardsActionState } from "@/app/actions/rewards";
import { Button } from "@/components/ui";

export function ClaimButton({ questKey }: { questKey: string }) {
  const [state, formAction, pending] = useActionState<RewardsActionState, FormData>(claimQuestAction, null);
  return (
    <form action={formAction} className="flex flex-col items-end gap-1">
      <input type="hidden" name="questKey" value={questKey} />
      <Button type="submit" disabled={pending} className="px-4 py-1.5">
        Claim
      </Button>
      <p role="status" className={`text-sm ${state?.ok === false ? "font-bold text-gumamela" : "text-ink-soft"}`}>
        {state?.message}
      </p>
    </form>
  );
}
