"use client";
/**
 * Legendary end screens, rendered inside the LessonPlayer: `LegendaryFailed` for a run that ended on the
 * mistake past the cap, and `MissedAnswers`, the review of a run's wrong answers that both end screens show.
 * The run is over by then, so each answer can be explained (the server refuses while the run is live).
 */
import { useEffect, useRef } from "react";
import { LEGENDARY_MAX_MISTAKES } from "@/lib/game/legendary";
import { Tala } from "@/components/tala";
import { Button, ButtonLink } from "@/components/ui";
import { ExplainAnswer } from "./explain-answer";
import { answerLangOf, promptOf, type Missed } from "./missed";

/** The run's wrong answers: what was asked, the accepted answer, and Explain. Nothing when there were none. */
export function MissedAnswers({ missed }: { missed: readonly Missed[] }) {
  if (missed.length === 0) return null;
  return (
    <section aria-labelledby="missed-answers" className="w-full space-y-2 text-left">
      <h2 id="missed-answers" className="font-display text-2xl">
        {missed.length === 1 ? "Your mistake" : "Your mistakes"}
      </h2>
      <ul className="space-y-2">
        {missed.map((m) => {
          const prompt = promptOf(m.exercise);
          return (
            <li key={m.target.requestId} className="rounded-2xl border-2 border-line bg-surface p-3">
              <p lang={prompt.lang} className="font-bold">
                {prompt.text}
              </p>
              <p className="text-ink-soft">
                Answer: <span lang={answerLangOf(m.exercise)}>{m.correctAnswer}</span>
              </p>
              <ExplainAnswer target={m.target} shownNote={null} label={`Explain: ${prompt.text}`} />
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/** The run ended on one mistake too many: no XP, nothing lost, and a new run is a tap away. */
export function LegendaryFailed({ missed, onRetry }: { missed: readonly Missed[]; onRetry: () => void }) {
  // The player tree was just replaced, so focus would fall to <body>: put it on the heading.
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    heading.current?.focus();
  }, []);
  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col items-center justify-center gap-6 px-5 py-10 text-center">
      <Tala size={120} mood="sad" />
      <div>
        <h1 ref={heading} tabIndex={-1} className="font-display text-4xl outline-none">
          So close!
        </h1>
        <p className="mt-2 text-lg text-ink-soft">
          A Legendary run allows {LEGENDARY_MAX_MISTAKES} mistakes, and that was one more. No hearts or XP were lost:
          try again whenever you’re ready.
        </p>
      </div>
      <Button onClick={onRetry} className="w-full">
        Try again
      </Button>
      <ButtonLink href="/learn" variant="secondary" className="w-full">
        Back to the path
      </ButtonLink>
      <MissedAnswers missed={missed} />
    </main>
  );
}
