"use client";
/**
 * The player for placement tests, unit checkpoints and test-outs (`src/server/assessment.ts`). It
 * differs from the lesson player on purpose: one question at a time, no hearts, no feedback after an
 * answer (the server does not say whether it was right, only what to ask next), no second tries, and a
 * results screen that is about the test, not XP. An intro comes first because starting a test-out uses
 * up its hourly try.
 */
import type { Route } from "next";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { answerTestAction, finishTestAction, startTestAction, type TestRequest } from "@/app/actions/assessment";
import type { ClientExercise } from "@/lib/content/client-view";
import type { TestResult } from "@/server/assessment";
import { CloseIcon } from "@/components/icons";
import { Button, ButtonLink } from "@/components/ui";
import { ExerciseView } from "./exercise-view";
import { dialogOpen } from "./keys";
import { TestResults } from "./test-results";

/** What the intro screen says; built by the page, which knows the unit names. */
export type TestIntro = { heading: string; points: string[]; cta: string; image?: "tala" };

type Phase = "intro" | "starting" | "answering" | "checking" | "finishing" | "done" | "error";

/** The answer a learner who doesn't know sends: well-formed for every type and graded wrong. */
const DONT_KNOW = { unknown: true } as const;

export function TestPlayer({ request, intro }: { request: TestRequest; intro: TestIntro }) {
  const router = useRouter();
  const [phase, setPhase] = useState<Phase>("intro");
  const [error, setError] = useState<string | null>(null);
  const [attemptId, setAttemptId] = useState<string | null>(null);
  const [total, setTotal] = useState(0);
  const [answered, setAnswered] = useState(0);
  const [exercise, setExercise] = useState<ClientExercise | null>(null);
  const [answer, setAnswer] = useState<unknown | null>(null);
  const [result, setResult] = useState<TestResult | null>(null);
  const quitRef = useRef<HTMLDialogElement>(null);
  const started = useRef(false);

  const start = useCallback(async () => {
    if (started.current) return;
    started.current = true;
    setPhase("starting");
    const r = await startTestAction(request);
    if (!r.ok) {
      setError(r.message);
      setPhase("error");
      return;
    }
    setAttemptId(r.data.attemptId);
    setTotal(r.data.total);
    setExercise(r.data.exercise);
    setPhase("answering");
  }, [request]);

  const submit = useCallback(
    async (value: unknown) => {
      if (!attemptId || !exercise || phase !== "answering") return;
      setPhase("checking");
      const r = await answerTestAction(attemptId, exercise.id, value);
      if (!r.ok) {
        setError(r.message);
        setPhase("error");
        return;
      }
      setAnswered(r.data.answered);
      setAnswer(null);
      if (r.data.next) {
        setExercise(r.data.next);
        setPhase("answering");
        return;
      }
      setPhase("finishing");
      const done = await finishTestAction(attemptId);
      if (!done.ok) {
        setError(done.message);
        setPhase("error");
        return;
      }
      setResult(done.data);
      setPhase("done");
    },
    [attemptId, exercise, phase],
  );

  // Enter checks the answer, except behind an open dialog.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Enter" || e.repeat || dialogOpen() || phase !== "answering" || answer === null) return;
      e.preventDefault();
      void submit(answer);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [phase, answer, submit]);

  if (phase === "done" && result) return <TestResults result={result} />;

  const progress = total ? Math.round((answered / total) * 100) : 0;
  const busy = phase !== "answering";

  return (
    <div className="flex min-h-dvh flex-col bg-surface">
      <header className="mx-auto flex w-full max-w-3xl items-center gap-4 px-4 pt-5 sm:px-6">
        <button
          type="button"
          onClick={() =>
            phase === "intro" || phase === "error" ? router.push("/learn") : quitRef.current?.showModal()
          }
          className="rounded-xl p-1.5 text-ink-soft hover:bg-seaglass"
          aria-label="Quit test"
        >
          <CloseIcon />
        </button>
        {total > 0 && request.kind === "placement" && (
          // Placement stops early, so a count out of the cap would promise questions that may never come.
          <span className="flex-1 text-right font-bold text-ink-soft">Question {answered + 1}</span>
        )}
        {total > 0 && request.kind !== "placement" && (
          <>
            <div
              className="h-4 flex-1 overflow-hidden rounded-full bg-line"
              role="progressbar"
              aria-label="Test progress"
              aria-valuenow={progress}
              aria-valuemin={0}
              aria-valuemax={100}
            >
              <div
                className="h-full rounded-full bg-lagoon-bright transition-[width] duration-500"
                style={{ width: `${Math.max(progress, 3)}%` }}
              />
            </div>
            <span className="font-bold text-ink-soft">
              {Math.min(answered + 1, total)} / {total}
            </span>
          </>
        )}
      </header>

      <main className="mx-auto w-full max-w-2xl flex-1 px-5 pb-56 pt-8 sm:pt-12">
        {phase === "intro" && (
          <section aria-labelledby="test-intro" className="space-y-5">
            <h1 id="test-intro" className="font-display text-3xl">
              {intro.heading}
            </h1>
            <ul className="list-disc space-y-2 pl-5 text-lg text-ink-soft">
              {intro.points.map((p) => (
                <li key={p}>{p}</li>
              ))}
            </ul>
            <div className="grid gap-3 pt-2">
              <Button onClick={() => void start()}>{intro.cta}</Button>
              <ButtonLink href="/learn" variant="secondary">
                Not now
              </ButtonLink>
            </div>
          </section>
        )}
        {phase === "starting" && <p className="text-ink-soft">Getting your questions ready…</p>}
        {phase === "finishing" && <p className="text-ink-soft">Marking your test…</p>}
        {phase === "error" && (
          <div role="alert" className="space-y-4 rounded-3xl bg-gumamela-soft p-6">
            <p className="font-bold text-gumamela-fg">{error}</p>
            <Link href={"/learn" as Route} className="font-bold text-lagoon-fg underline">
              Back to the path
            </Link>
          </div>
        )}
        {exercise && (phase === "answering" || phase === "checking") && (
          <div key={exercise.id} data-exercise-id={exercise.id}>
            <ExerciseView
              exercise={exercise}
              locked={busy}
              onChange={setAnswer}
              onMatchSolved={() => void submit({ completed: true })}
              onSubmit={(a) => void submit(a)}
            />
          </div>
        )}
      </main>

      {(phase === "answering" || phase === "checking") && (
        <div className="fixed inset-x-0 bottom-0 border-t-2 border-line bg-surface pb-[env(safe-area-inset-bottom)]">
          <div className="mx-auto flex max-w-3xl flex-col-reverse gap-3 px-5 py-5 sm:flex-row sm:justify-between sm:px-6">
            <Button variant="secondary" disabled={busy} onClick={() => void submit(DONT_KNOW)}>
              I don’t know
            </Button>
            <Button disabled={busy || answer === null} onClick={() => void submit(answer)} className="sm:min-w-40">
              {phase === "checking" ? "Checking…" : "Check"}
            </Button>
          </div>
        </div>
      )}

      <dialog ref={quitRef} className="m-auto max-w-sm rounded-3xl border-2 border-line p-6 backdrop:bg-ink/40">
        <h2 className="font-display text-2xl">Quit this test?</h2>
        <p className="mt-2 text-ink-soft">Your answers aren’t saved and nothing changes on your path.</p>
        <div className="mt-6 grid gap-3">
          <Button onClick={() => quitRef.current?.close()}>Keep going</Button>
          <Button variant="secondary" onClick={() => router.push("/learn")}>
            Quit test
          </Button>
        </div>
      </dialog>
    </div>
  );
}
