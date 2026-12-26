"use client";
/**
 * Claim control for one finished daily quest: a plain form bound to `claimQuestAction` (works without
 * JavaScript) that turns into "Claimed" once the quest is claimed. The component stays mounted across
 * that change, so its `role="status"` message is announced and focus moves to it when the button
 * it was on disappears.
 */
import { useActionState, useEffect, useRef } from "react";
import { claimQuestAction, type RewardsActionState } from "@/app/actions/rewards";
import { Button } from "@/components/ui";

export function ClaimButton({ questKey, claimed }: { questKey: string; claimed: boolean }) {
  const [state, formAction, pending] = useActionState<RewardsActionState, FormData>(claimQuestAction, null);
  const status = useRef<HTMLParagraphElement>(null);
  const wasClaimed = useRef(claimed);
  useEffect(() => {
    // The button the learner just pressed is gone: put focus on the message that replaced it.
    if (claimed && !wasClaimed.current) status.current?.focus();
    wasClaimed.current = claimed;
  }, [claimed]);
  return (
    <form action={formAction} className="flex shrink-0 flex-col items-end gap-1">
      <input type="hidden" name="questKey" value={questKey} />
      {claimed ? (
        <span className="inline-flex items-center gap-1 font-bold text-lagoon">
          <span aria-hidden>✓</span>
          <span>Claimed</span>
        </span>
      ) : (
        <Button type="submit" disabled={pending} className="px-4 py-1.5">
          Claim
        </Button>
      )}
      <p
        ref={status}
        tabIndex={-1}
        role="status"
        className={`text-sm outline-none ${state?.ok === false ? "font-bold text-gumamela" : "text-ink-soft"}`}
      >
        {state?.message}
      </p>
    </form>
  );
}
