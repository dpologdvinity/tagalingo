"use client";
/**
 * Follow / Unfollow toggle. Calls the server action, shows its error (rate limit, private profile) next
 * to the button and keeps its own answer until the refreshed page props catch up.
 */
import { useState, useTransition } from "react";
import { setFollowAction } from "@/app/actions/social";
import { Button } from "@/components/ui";

export function FollowButton({ username, name, following }: { username: string; name: string; following: boolean }) {
  const [local, setLocal] = useState<boolean | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const shown = local ?? following;

  function toggle() {
    setError(null);
    start(async () => {
      const outcome = await setFollowAction(username, !shown);
      if (outcome.ok) setLocal(outcome.following);
      else setError(outcome.error);
    });
  }

  return (
    <span className="inline-flex flex-col items-end gap-1">
      <Button
        type="button"
        variant={shown ? "secondary" : "primary"}
        className="px-4 py-2"
        disabled={pending}
        aria-label={`${shown ? "Unfollow" : "Follow"} ${name}`}
        onClick={toggle}
      >
        {shown ? "Unfollow" : "Follow"}
      </Button>
      {error && (
        <span role="alert" className="max-w-56 text-right text-sm font-bold text-gumamela-fg">
          {error}
        </span>
      )}
    </span>
  );
}
