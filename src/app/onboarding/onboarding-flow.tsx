"use client";
/**
 * First-run onboarding: three one-question screens (why Tagalog, daily goal, how much you know), with
 * progress dots and a Back button, and a "Skip for now" that keeps the defaults. There is no reminder
 * step: the app has no reminders yet, and a placeholder would promise one.
 *
 * Each question is a radio group of large buttons. Moving between questions moves focus to the new
 * heading, so a screen reader announces it.
 */
import type { Route } from "next";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { completeOnboardingAction, skipOnboardingAction } from "@/app/actions/onboarding";
import { Logo, Tala } from "@/components/tala";
import { Button } from "@/components/ui";
import {
  DEFAULT_DAILY_GOAL_XP,
  LEARNING_REASONS,
  ONBOARDING_GOALS,
  welcomeFor,
  type LearningReason,
  type StartChoice,
} from "@/lib/onboarding";

const STEPS = 3;

/**
 * One choice in a radio group: a native radio (so arrow keys, grouping and screen readers behave) hidden
 * visually, inside a label drawn as a card.
 */
function Choice({
  name,
  checked,
  onSelect,
  label,
  hint,
}: {
  name: string;
  checked: boolean;
  onSelect: () => void;
  label: string;
  hint?: string;
}) {
  return (
    <label
      className={`relative flex w-full cursor-pointer flex-col rounded-2xl border-2 px-4 py-3.5 text-left transition-[transform,box-shadow] active:translate-y-[2px] has-focus-visible:outline-3 has-focus-visible:outline-offset-2 has-focus-visible:outline-mango ${
        checked
          ? "border-lagoon-bright bg-lagoon-soft text-lagoon-fg shadow-press-lagoon"
          : "border-line bg-surface text-ink shadow-press"
      }`}
    >
      <input
        type="radio"
        name={name}
        checked={checked}
        onChange={onSelect}
        className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
      />
      <span className="text-lg font-bold">{label}</span>
      {hint && <span className={checked ? "text-lagoon-fg" : "text-ink-soft"}>{hint}</span>}
    </label>
  );
}

export function OnboardingFlow({ name }: { name: string }) {
  const router = useRouter();
  const [step, setStep] = useState(0);
  const [reason, setReason] = useState<LearningReason | null>(null);
  const [goal, setGoal] = useState<number>(DEFAULT_DAILY_GOAL_XP);
  const [start, setStart] = useState<StartChoice | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);

  // Not on first paint: the page itself is the first thing announced.
  const moved = useRef(false);
  useEffect(() => {
    if (moved.current) heading.current?.focus();
    moved.current = true;
  }, [step]);

  const ready = step === 0 ? reason !== null : step === 1 ? true : start !== null;

  async function leave(next: Promise<{ ok: true; data: { href: string } } | { ok: false; message: string }>) {
    setBusy(true);
    setError(null);
    const r = await next;
    if (r.ok) router.push(r.data.href as Route);
    else {
      setError(r.message);
      setBusy(false);
    }
  }

  const finish = () => leave(completeOnboardingAction({ reason, dailyGoalXp: goal, start: start ?? "new" }));
  const advance = () => (step < STEPS - 1 ? setStep(step + 1) : void finish());

  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col px-5 py-6">
      <header className="flex items-center justify-between gap-3">
        <Link href="/" aria-label="Tagalingo home">
          <Logo />
        </Link>
        <Button
          variant="ghost"
          className="px-3 py-2"
          disabled={busy}
          onClick={() => void leave(skipOnboardingAction())}
        >
          Skip for now
        </Button>
      </header>

      <div className="mt-6 flex items-center gap-3">
        <button
          type="button"
          onClick={() => setStep(step - 1)}
          disabled={step === 0 || busy}
          aria-label="Back"
          className="rounded-xl px-2 py-1 text-lg font-bold text-lagoon-fg hover:bg-lagoon-soft disabled:invisible"
        >
          <span aria-hidden>←</span>
        </button>
        <p className="sr-only">
          Step {step + 1} of {STEPS}
        </p>
        <ol className="flex flex-1 justify-center gap-2" aria-hidden>
          {Array.from({ length: STEPS }, (_, i) => (
            <li key={i} className={`h-3 w-10 rounded-full ${i <= step ? "bg-lagoon-bright" : "bg-line"}`} />
          ))}
        </ol>
        <span className="w-9" aria-hidden />
      </div>

      <div className="flex flex-1 flex-col justify-center py-8">
        <div className="mb-6 flex items-center gap-4">
          <Tala size={72} mood="happy" />
          <p className="text-ink-soft">
            {step === 0 ? `Kumusta, ${name}! A few quick questions.` : step === 1 ? welcomeFor(reason) : "Last one."}
          </p>
        </div>

        {step === 0 && (
          <section aria-labelledby="q">
            <h1 id="q" ref={heading} tabIndex={-1} className="font-display text-3xl outline-none">
              Why are you learning Tagalog?
            </h1>
            <fieldset aria-labelledby="q" className="mt-5 grid gap-3 border-0 p-0">
              {LEARNING_REASONS.map((r) => (
                <Choice
                  name="reason"
                  key={r.id}
                  checked={reason === r.id}
                  onSelect={() => setReason(r.id)}
                  label={r.label}
                />
              ))}
            </fieldset>
          </section>
        )}

        {step === 1 && (
          <section aria-labelledby="q">
            <h1 id="q" ref={heading} tabIndex={-1} className="font-display text-3xl outline-none">
              How much do you want to learn each day?
            </h1>
            <fieldset aria-labelledby="q" className="mt-5 grid gap-3 border-0 p-0">
              {ONBOARDING_GOALS.map((g) => (
                <Choice
                  name="goal"
                  key={g.xp}
                  checked={goal === g.xp}
                  onSelect={() => setGoal(g.xp)}
                  label={`${g.label}: ${g.xp} XP a day`}
                  hint={g.hint}
                />
              ))}
            </fieldset>
          </section>
        )}

        {step === 2 && (
          <section aria-labelledby="q">
            <h1 id="q" ref={heading} tabIndex={-1} className="font-display text-3xl outline-none">
              How much Tagalog do you know?
            </h1>
            <fieldset aria-labelledby="q" className="mt-5 grid gap-3 border-0 p-0">
              <Choice
                name="start"
                checked={start === "new"}
                onSelect={() => setStart("new")}
                label="I’m new"
                hint="Start with Unit 1 and your first lesson."
              />
              <Choice
                name="start"
                checked={start === "placement"}
                onSelect={() => setStart("placement")}
                label="Find my level"
                hint="Answer 15 quick questions and we’ll open the units you already know."
              />
            </fieldset>
          </section>
        )}

        {error && (
          <p role="alert" className="mt-4 rounded-2xl bg-gumamela-soft p-3 font-bold text-gumamela-fg">
            {error}
          </p>
        )}
      </div>

      <Button onClick={advance} disabled={!ready || busy} className="w-full">
        {busy ? "Saving…" : step < STEPS - 1 ? "Continue" : "Let’s go"}
      </Button>
    </main>
  );
}
