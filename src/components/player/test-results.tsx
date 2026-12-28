/**
 * The results screen of a placement test, checkpoint or test-out. It reports the outcome and what
 * changed on the path; it never shows which questions were wrong, so a test can't be used to read answers.
 */
import type { Route } from "next";
import { useEffect, useRef, type ReactNode } from "react";
import { Confetti } from "@/components/confetti";
import { GemIcon, TrophyIcon } from "@/components/icons";
import { Tala } from "@/components/tala";
import { ButtonLink } from "@/components/ui";
import { PASS_FRACTION } from "@/lib/game/assessment";
import type { TestResult } from "@/server/assessment";

/** The path, scrolled to a unit. */
const pathAt = (unitId: string | undefined) => (unitId ? `/learn#unit-${unitId}` : "/learn") as Route;

/** The results heading takes focus when the screen appears, so a screen reader announces the outcome. */
function Heading({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLHeadingElement>(null);
  useEffect(() => ref.current?.focus(), []);
  return (
    <h1 ref={ref} tabIndex={-1} className="font-display text-4xl outline-none">
      {children}
    </h1>
  );
}

function Shell({ children, confetti = false }: { children: ReactNode; confetti?: boolean }) {
  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col items-center justify-center gap-5 px-5 py-10 text-center">
      {confetti && <Confetti />}
      {children}
    </main>
  );
}

function Gems({ result }: { result: TestResult }) {
  if (result.gems.total === 0 && result.achievements.length === 0) return null;
  return (
    <div className="w-full space-y-2 rounded-3xl border-2 border-line bg-surface p-4 text-left">
      {result.gems.total > 0 && (
        <p className="flex items-center gap-2 font-bold">
          <GemIcon size={22} /> +{result.gems.total} gems
        </p>
      )}
      {result.achievements.length > 0 && (
        <ul aria-label="Achievements unlocked" className="space-y-1 text-ink-soft">
          {result.achievements.map((a) => (
            <li key={`${a.key}:${a.tier}`}>
              {a.title}, tier {a.tier} (+{a.gems} gems)
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export function TestResults({ result }: { result: TestResult }) {
  const { unit } = result;

  if (result.kind === "PLACEMENT") {
    return (
      <Shell>
        <Tala size={132} mood="cheer" className="animate-hop" />
        <Heading>You placed into Unit {unit?.order ?? 1}</Heading>
        {unit && <p className="text-xl font-bold">{unit.title}</p>}
        <p className="text-ink-soft">
          {result.unlockedLessons > 0
            ? `We opened ${result.unlockedLessons} ${result.unlockedLessons === 1 ? "lesson" : "lessons"} you already know. You can still replay any of them.`
            : "You’re starting right at the beginning. Every great journey does."}
        </p>
        <ButtonLink href={pathAt(unit?.id)} className="w-full">
          Go to my path
        </ButtonLink>
      </Shell>
    );
  }

  if (result.kind === "CHECKPOINT") {
    const score = `${result.correct} of ${result.total}`;
    if (!result.passed)
      return (
        <Shell>
          <Tala size={120} mood="sad" />
          <Heading>Not quite yet</Heading>
          <p className="text-ink-soft">
            You got {score}. You need {Math.ceil(result.total * PASS_FRACTION)} to crown {unit?.title ?? "this unit"}.
            Practise the unit, then try again. There’s no limit.
          </p>
          <ButtonLink href={unit ? (`/practice?unit=${unit.id}` as Route) : "/learn"} className="w-full">
            Practise this unit
          </ButtonLink>
          <ButtonLink
            href={unit ? (`/checkpoint/${unit.id}` as Route) : "/learn"}
            variant="secondary"
            className="w-full"
          >
            Try the checkpoint again
          </ButtonLink>
          <ButtonLink href={pathAt(unit?.id)} variant="ghost">
            Back to the path
          </ButtonLink>
        </Shell>
      );
    return (
      <Shell confetti={result.crowned}>
        <span className="rounded-full bg-mango p-5 text-ink">
          <TrophyIcon size={72} />
        </span>
        <Heading>{result.crowned ? "Unit crowned!" : "Checkpoint passed"}</Heading>
        <p className="text-xl font-bold">{unit?.title}</p>
        <p className="text-ink-soft">
          {score} right.{" "}
          {result.crowned
            ? "The trophy is on your path."
            : "You’d already crowned this unit, so there are no new gems."}
        </p>
        <Gems result={result} />
        <ButtonLink href={pathAt(unit?.id)} className="w-full">
          Back to the path
        </ButtonLink>
      </Shell>
    );
  }

  // TESTOUT
  if (!result.passed)
    return (
      <Shell>
        <Tala size={120} mood="sad" />
        <Heading>Not this time</Heading>
        <p className="text-ink-soft">
          You got {result.correct} of {result.total}, and {Math.ceil(result.total * PASS_FRACTION)} are needed to jump
          ahead. Keep going through the lessons. You can try again in an hour.
        </p>
        <ButtonLink href="/learn" className="w-full">
          Back to the path
        </ButtonLink>
      </Shell>
    );
  return (
    <Shell confetti>
      <Tala size={132} mood="cheer" className="animate-hop" />
      <Heading>You jumped to Unit {unit?.order}</Heading>
      {unit && <p className="text-xl font-bold">{unit.title}</p>}
      <p className="text-ink-soft">
        We opened {result.unlockedLessons} {result.unlockedLessons === 1 ? "lesson" : "lessons"} before it. You can
        replay any of them.
      </p>
      <ButtonLink href={pathAt(unit?.id)} className="w-full">
        Go to Unit {unit?.order}
      </ButtonLink>
    </Shell>
  );
}
