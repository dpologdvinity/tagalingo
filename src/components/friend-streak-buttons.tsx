"use client";
/**
 * Friend streak buttons: invite a mutual friend (on their profile) and accept, decline, cancel or end (on the
 * friends screen and profiles). Each calls its server action, shows the action's error (rate limit, a full set
 * of streaks, an invite no longer open, or a failed request) next to the button, and leaves the refreshed page
 * to show the result.
 */
import { useEffect, useRef, useState, useTransition } from "react";
import { friendStreakAction, inviteFriendStreakAction } from "@/app/actions/social";
import { Button } from "@/components/ui";

/** A button and the error line under it. With `confirm`, the first press asks before running. */
function ActionButton({
  label,
  ariaLabel,
  variant,
  confirm,
  run,
}: {
  label: string;
  ariaLabel: string;
  variant: "primary" | "secondary" | "ghost";
  confirm?: string;
  run: () => Promise<{ ok: true } | { ok: false; error: string }>;
}) {
  const [error, setError] = useState<string | null>(null);
  const [asking, setAsking] = useState(false);
  const [pending, start] = useTransition();
  const trigger = useRef<HTMLButtonElement>(null);
  const keep = useRef<HTMLButtonElement>(null);
  const asked = useRef(false);
  // The question replaces the button that had focus: move focus to "Keep it", and back to the button after.
  useEffect(() => {
    if (asking) keep.current?.focus();
    else if (asked.current) trigger.current?.focus();
    asked.current = asking;
  }, [asking]);
  const go = () => {
    setError(null);
    start(async () => {
      try {
        const outcome = await run();
        if (!outcome.ok) setError(outcome.error);
      } catch {
        // A thrown action (network drop, a server error) would otherwise fail silently.
        setError("Something went wrong. Try again.");
      }
      setAsking(false);
    });
  };
  return (
    <span className="inline-flex flex-col items-end gap-1">
      {asking ? (
        <span role="group" aria-label={ariaLabel} className="flex flex-wrap items-center justify-end gap-2">
          <span className="text-sm font-bold">{confirm}</span>
          <Button type="button" variant="danger" className="px-4 py-2" disabled={pending} onClick={go}>
            Yes, end it
          </Button>
          <Button ref={keep} type="button" variant="secondary" className="px-4 py-2" onClick={() => setAsking(false)}>
            Keep it
          </Button>
        </span>
      ) : (
        <Button
          ref={trigger}
          type="button"
          variant={variant}
          className="px-4 py-2"
          disabled={pending}
          aria-label={ariaLabel}
          onClick={confirm ? () => setAsking(true) : go}
        >
          {label}
        </Button>
      )}
      {error && (
        <span role="alert" className="max-w-56 text-right text-sm font-bold text-gumamela-fg">
          {error}
        </span>
      )}
    </span>
  );
}

/** "Start a friend streak" with `name` (`username`), a mutual friend. */
export function InviteFriendStreakButton({ username, name }: { username: string; name: string }) {
  return (
    <ActionButton
      label="Start a friend streak"
      ariaLabel={`Start a friend streak with ${name}`}
      variant="secondary"
      run={() => inviteFriendStreakAction(username)}
    />
  );
}

const LABELS = {
  accept: { label: "Accept", aria: "Accept the friend streak invite from" },
  decline: { label: "Decline", aria: "Decline the friend streak invite from" },
  cancel: { label: "Cancel", aria: "Cancel the friend streak invite to" },
  end: { label: "End", aria: "End the friend streak with" },
} as const;

/** One answer to a streak or invite with `name` (`username`): accept, decline, cancel (an invite sent) or end. */
export function FriendStreakButton({
  streakId,
  kind,
  name,
  username,
}: {
  streakId: string;
  kind: keyof typeof LABELS;
  name: string;
  username: string;
}) {
  const action = kind === "cancel" ? "end" : kind;
  return (
    <ActionButton
      label={LABELS[kind].label}
      ariaLabel={`${LABELS[kind].aria} ${name}`}
      variant={kind === "accept" ? "primary" : kind === "end" ? "ghost" : "secondary"}
      confirm={kind === "end" ? "End this friend streak?" : undefined}
      run={() => friendStreakAction(streakId, action, username)}
    />
  );
}
