"use client";
/**
 * The card shown on the first app screen after a league week is settled: where the learner finished and
 * what it did to their tier. A promotion gets confetti (which respects reduced motion). It is a labelled
 * section above the page, not a modal, so it never traps focus or blocks the page; the headline is a
 * paragraph so it does not sit above the page's own h1. "Got it" records that it was seen.
 */
import { useTransition } from "react";
import { dismissLeagueResultAction } from "@/app/actions/league";
import { Confetti } from "@/components/confetti";
import { TierBadge } from "@/components/league";
import { Button, Card } from "@/components/ui";
import type { LeagueResultView } from "@/server/league";

const ordinal = (n: number): string => {
  const rest = n % 100;
  if (rest >= 11 && rest <= 13) return `${n}th`;
  return `${n}${({ 1: "st", 2: "nd", 3: "rd" } as Record<number, string>)[n % 10] ?? "th"}`;
};

function headline(r: LeagueResultView): string {
  if (r.outcome === "promoted") return `Promoted to ${r.toName}!`;
  if (r.outcome === "demoted") return `Moved down to ${r.toName}`;
  return `You stay in ${r.toName}`;
}

export function LeagueResultCard({ result }: { result: LeagueResultView }) {
  const [pending, start] = useTransition();
  return (
    <Card label="Last week’s league result" className="mb-4 flex items-center gap-4">
      {result.outcome === "promoted" && <Confetti />}
      <TierBadge tier={result.toTier} size={56} />
      <div className="min-w-0 flex-1" data-testid="league-result">
        <p className="font-display text-2xl">{headline(result)}</p>
        <p className="text-ink-soft">
          Last week’s {result.fromName} League: you finished {ordinal(result.rank)} of {result.size}.
          {result.gems > 0 && ` You earned ${result.gems} gems for the podium.`}
        </p>
      </div>
      <Button variant="secondary" disabled={pending} onClick={() => start(() => dismissLeagueResultAction())}>
        Got it
      </Button>
    </Card>
  );
}
