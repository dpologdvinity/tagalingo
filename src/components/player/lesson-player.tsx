"use client";
/**
 * The player for lessons and practice sessions: one step at a time. An exercise step is Check →
 * feedback sheet → Continue; a grammar card step introduces a new pattern before its first drill
 * and is dismissed with "Got it". Wrong answers go to the back of the queue, so a session ends once
 * every exercise has been answered correctly (cards are never re-queued). The server picks the
 * exercises, grades every answer and owns hearts and XP.
 *
 * A dropped connection or server error while an answer is checked or the lesson is saved is not fatal:
 * the call is retried once, then the player shows "Connection lost" with a focused Retry button and
 * keeps the learner's answer. Retries reuse one request id per Check, so the server grades (and charges
 * a heart) once, and completion replays its stored result, so XP is awarded once. Going back online
 * retries by itself.
 *
 * The feedback sheet's "Explain" asks why the answer was right or wrong, naming the graded Check by its
 * request id (see `explain-answer.tsx`); speaking skips and match pairs have nothing to explain.
 *
 * A Legendary run (`session.kind === "legendary"`) is the same loop with the help taken away: the server
 * sends no grammar cards or "?" chips, the header counts the mistakes left instead of hearts, and the sheet
 * has no Explain. The mistake past the cap ends the run. Either way the end screen lists the wrong answers,
 * and those can be explained there, once the run is over.
 */
import type { Route } from "next";
import dynamic from "next/dynamic";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { abandonUnlessLeaving } from "./stall";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { CONNECTION_LOST, callResilient } from "@/lib/resilient-call";
import {
  answerAction,
  completeLessonAction,
  startLegendaryAction,
  startLessonAction,
  startPracticeAction,
} from "@/app/actions/lesson";
import type { ClientExercise } from "@/lib/content/client-view";
import type { LessonCard } from "@/server/grammar";
import type { AnswerFeedback, LessonResult, PracticeScope } from "@/server/lessons";
import { LEGENDARY_MAX_MISTAKES } from "@/lib/game/legendary";
import { CheckIcon, CloseIcon, CrownIcon, HeartIcon } from "@/components/icons";
import { Button } from "@/components/ui";
import { useSound } from "@/components/use-sound";
import { GrammarCardView, PatternChip } from "./grammar-card";
import { ExplainAnswer, type ExplainTarget } from "./explain-answer";
import { chipOwnsEnter, dialogOpen, explainOwnsEnter, isControl } from "./keys";
import { ExerciseView } from "./exercise-view";
import { buildSteps, chipCards, type ExercisePatterns, type Step } from "./steps";
import { LessonResults, OutOfHearts, ReviewCaughtUp } from "./lesson-screens";
import type { Missed } from "./missed";

/**
 * The Legendary end screens render only after a run ends, so they load on demand: a normal lesson never pays for
 * them, and a Legendary run fetches them in the background when it starts.
 */
const loadLegendaryScreens = () => import("./legendary-screens");
const LegendaryFailed = dynamic(() => loadLegendaryScreens().then((m) => m.LegendaryFailed));
const MissedAnswers = dynamic(() => loadLegendaryScreens().then((m) => m.MissedAnswers));

type Phase =
  | "starting"
  | "answering"
  | "checking"
  | "feedback"
  | "finishing"
  /** The answer or completion call failed transiently; `pending` holds what Retry re-sends. */
  | "connection_lost"
  | "done"
  | "out_of_hearts"
  /** A Legendary run ended on the mistake past the cap. */
  | "out_of_mistakes"
  | "review_caught_up"
  | "error";

/** The call a Retry re-sends. An answer keeps its request id so the server can recognise the repeat. */
type Pending = { kind: "answer"; exerciseId: string; value: unknown; requestId: string } | { kind: "complete" };

/** The browser's connectivity (`navigator.onLine`), true on the server so the first render shows no banner. */
function useOnline(): boolean {
  return useSyncExternalStore(
    (notify) => {
      window.addEventListener("online", notify);
      window.addEventListener("offline", notify);
      return () => {
        window.removeEventListener("online", notify);
        window.removeEventListener("offline", notify);
      };
    },
    () => navigator.onLine,
    () => true,
  );
}

export type PlaySession =
  | { kind: "lesson"; lessonId: string }
  | { kind: "practice"; scope: PracticeScope }
  | { kind: "legendary"; unitId: string; unitTitle: string };

/** The server action that starts `session`'s attempt. */
function startSession(session: PlaySession) {
  if (session.kind === "lesson") return startLessonAction(session.lessonId);
  if (session.kind === "legendary") return startLegendaryAction(session.unitId);
  return startPracticeAction(session.scope);
}

type PlayerProps = {
  session: PlaySession;
  /** Where to practise for a heart when out of hearts (lessons only). */
  practiceHref?: Route | null;
  hearts: number;
  nextHeartAt: string | null;
  /** The learner's "Sound effects" setting. */
  soundEffects: boolean;
};

/**
 * The player. "Try again" after a failed Legendary run remounts it (a new `key`), which starts a fresh
 * attempt with fresh state; navigating to the same page would keep the ended player mounted.
 */
export function LessonPlayer(props: PlayerProps) {
  const [run, setRun] = useState(0);
  return <Player key={run} {...props} onRestart={() => setRun((n) => n + 1)} />;
}

function Player({
  session,
  hearts: initialHearts,
  nextHeartAt: initialNext,
  practiceHref = null,
  soundEffects,
  onRestart,
}: PlayerProps & { onRestart: () => void }) {
  const play = useSound(soundEffects);
  const router = useRouter();
  const leaving = useRef(false); // set once Quit starts a navigation, which a stall abandon must not cancel
  const [phase, setPhase] = useState<Phase>("starting");
  const [error, setError] = useState<string | null>(null);
  const [attemptId, setAttemptId] = useState<string | null>(null);
  const [exercises, setExercises] = useState<ClientExercise[]>([]);
  const [cards, setCards] = useState<LessonCard[]>([]);
  const [exercisePatterns, setExercisePatterns] = useState<ExercisePatterns>({});
  const [queue, setQueue] = useState<Step[]>([]);
  const [totalSteps, setTotalSteps] = useState(0);
  const [shown, setShown] = useState<ReadonlySet<string>>(new Set()); // cards dismissed this session
  const [solved, setSolved] = useState(0); // steps done: correct exercises plus dismissed cards
  const [answer, setAnswer] = useState<unknown | null>(null);
  const [feedback, setFeedback] = useState<AnswerFeedback | null>(null);
  const [graded, setGraded] = useState<ExplainTarget | null>(null); // the Check that `feedback` answers
  const [hearts, setHearts] = useState(initialHearts);
  const [nextHeartAt, setNextHeartAt] = useState(initialNext);
  const [result, setResult] = useState<LessonResult | null>(null);
  const [mistakesLeft, setMistakesLeft] = useState(LEGENDARY_MAX_MISTAKES);
  const [missed, setMissed] = useState<Missed[]>([]); // Legendary: wrong Checks, for the end screen's review
  const [round, setRound] = useState(0); // remounts the exercise when it comes back around
  const quitRef = useRef<HTMLDialogElement>(null);
  const pending = useRef<Pending | null>(null);
  const parked = useRef(false); // pending is waiting behind the Retry button, not in flight
  const online = useOnline();

  const step: Step | undefined = queue[0];
  const current: ClientExercise | undefined = step?.kind === "exercise" ? step.exercise : undefined;
  const practice = session.kind === "practice";
  const legendary = session.kind === "legendary";

  // Start exactly one attempt per mount (StrictMode runs effects twice in development).
  const started = useRef(false);
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    if (session.kind === "legendary") void loadLegendaryScreens();
    startSession(session).then((r) => {
      if (r.ok) {
        setAttemptId(r.data.attemptId);
        const steps = buildSteps(r.data.exercises, r.data.cards, r.data.exercisePatterns);
        setExercises(r.data.exercises);
        setCards(r.data.cards);
        setExercisePatterns(r.data.exercisePatterns);
        setQueue(steps);
        setTotalSteps(steps.length);
        setPhase("answering");
      } else if (r.code === "no_hearts") setPhase("out_of_hearts");
      else if (r.code === "review_caught_up") setPhase("review_caught_up");
      else {
        setError(r.message);
        setPhase("error");
      }
    });
  }, [session]);

  /**
   * Next.js runs server actions one at a time, so an answer that never gets a response would keep every
   * later call (the retry included) waiting behind it. A same-page navigation preempts the stalled action:
   * it is discarded and the queue moves on. The server dedupes the abandoned call by request id.
   */
  const abandonStalled = useCallback(() => {
    abandonUnlessLeaving(leaving, () => {
      // The current URL is a valid route by construction, but typed routes can't know that from a string.
      router.replace(`${window.location.pathname}${window.location.search}` as Route, { scroll: false });
    });
  }, [router]);

  /** Send the pending answer or completion; on a transient failure park it behind the Retry button. */
  const send = useCallback(
    async (p: Pending) => {
      if (!attemptId) return;
      pending.current = p;
      parked.current = false;
      if (p.kind === "answer") {
        setPhase("checking");
        const r = await callResilient(() => answerAction(attemptId, p.exerciseId, p.value, p.requestId), {
          onTimeout: abandonStalled,
        });
        if (r === CONNECTION_LOST) {
          parked.current = true;
          setPhase("connection_lost");
          return;
        }
        pending.current = null;
        if (!r.ok) {
          setError(r.message);
          setPhase("error");
          return;
        }
        setFeedback(r.data);
        const target = { attemptId, exerciseId: p.exerciseId, requestId: p.requestId };
        setGraded(target);
        if (typeof r.data.mistakesLeft === "number") setMistakesLeft(r.data.mistakesLeft);
        const exercise = exercises.find((e) => e.id === p.exerciseId);
        if (legendary && exercise && !r.data.correct && !r.data.skipped)
          setMissed((m) => [...m, { exercise, correctAnswer: r.data.correctAnswer, target }]);
        // A speaking skip is neither right nor wrong, so it stays quiet.
        if (!r.data.skipped) play(r.data.correct ? "correct" : "wrong");
        setHearts(r.data.hearts);
        setNextHeartAt(r.data.nextHeartAt);
        setPhase("feedback");
        return;
      }
      setPhase("finishing");
      // Completion settles achievements, quests and leagues in one locked transaction, so it gets longer than grading.
      const r = await callResilient(() => completeLessonAction(attemptId), {
        timeoutMs: 15_000,
        onTimeout: abandonStalled,
      });
      if (r === CONNECTION_LOST) {
        parked.current = true;
        setPhase("connection_lost");
        return;
      }
      pending.current = null;
      if (r.ok) {
        setResult(r.data);
        setPhase("done");
        router.refresh();
      } else {
        setError(r.message);
        setPhase("error");
      }
    },
    [abandonStalled, attemptId, exercises, legendary, play, router],
  );

  const submit = useCallback(
    async (value: unknown) => {
      if (!attemptId || !current) return;
      await send({ kind: "answer", exerciseId: current.id, value, requestId: crypto.randomUUID() });
    },
    [attemptId, current, send],
  );

  const retry = useCallback(() => {
    if (pending.current) void send(pending.current);
  }, [send]);

  // Going back online retries whatever is parked behind the Retry button.
  useEffect(() => {
    const goOnline = () => {
      if (parked.current && pending.current) void send(pending.current);
    };
    window.addEventListener("online", goOnline);
    return () => window.removeEventListener("online", goOnline);
  }, [send]);

  const onMatchSolved = useCallback(() => void submit({ completed: true }), [submit]);

  /** Leave the card on screen: it counts as done and never comes back. */
  const dismissCard = useCallback(() => {
    if (step?.kind !== "card") return;
    setShown((s) => new Set(s).add(step.card.slug));
    setQueue(queue.slice(1));
    setSolved((n) => n + 1);
    setRound((n) => n + 1);
  }, [step, queue]);

  const advance = useCallback(async () => {
    if (!feedback || !attemptId) return;
    if (feedback.outOfHearts) {
      setPhase("out_of_hearts");
      return;
    }
    if (feedback.outOfMistakes) {
      setPhase("out_of_mistakes");
      return;
    }
    const [head, ...rest] = queue;
    const nextQueue = feedback.correct ? rest : [...rest, head!];
    const nextSolved = feedback.correct ? solved + 1 : solved;
    setQueue(nextQueue);
    setSolved(nextSolved);
    setAnswer(null);
    setFeedback(null);
    setGraded(null);
    setRound((n) => n + 1);
    if (nextQueue.length > 0) {
      setPhase("answering");
      return;
    }
    await send({ kind: "complete" });
  }, [feedback, attemptId, queue, solved, send]);

  // Enter checks or continues (or dismisses a card), except while a dialog (quit, grammar help) is open
  // or on the "?" chip, which should get the key itself.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Enter" || e.repeat || dialogOpen() || chipOwnsEnter(e.target)) return;
      if (phase === "answering" && step?.kind === "card") {
        if (isControl(e.target)) return;
        e.preventDefault();
        dismissCard();
      } else if (phase === "answering" && answer !== null && current?.type !== "match_pairs") {
        e.preventDefault();
        void submit(answer);
      } else if (phase === "feedback") {
        if (explainOwnsEnter(e.target)) return;
        e.preventDefault();
        void advance();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [phase, answer, step, current, submit, advance, dismissCard]);

  if (phase === "out_of_hearts") return <OutOfHearts nextHeartAt={nextHeartAt} practiceHref={practiceHref} />;
  if (phase === "review_caught_up") return <ReviewCaughtUp />;
  if (phase === "out_of_mistakes" && session.kind === "legendary")
    return <LegendaryFailed missed={missed} onRetry={onRestart} />;
  if (phase === "done" && result)
    return (
      <LessonResults result={result} total={exercises.length} soundEffects={soundEffects}>
        {legendary && <MissedAnswers missed={missed} />}
      </LessonResults>
    );

  const progress = totalSteps ? Math.round((solved / totalSteps) * 100) : 0;
  const locked = phase !== "answering";

  return (
    <div className="flex min-h-dvh flex-col bg-surface">
      <header className="mx-auto flex w-full max-w-3xl items-center gap-4 px-4 pt-5 sm:px-6">
        <button
          type="button"
          onClick={() => quitRef.current?.showModal()}
          className="rounded-xl p-1.5 text-ink-soft hover:bg-seaglass"
          aria-label={legendary ? "Quit the Legendary run" : practice ? "Quit practice" : "Quit lesson"}
        >
          <CloseIcon />
        </button>
        <div
          className="h-4 flex-1 overflow-hidden rounded-full bg-line"
          role="progressbar"
          aria-label="Lesson progress"
          aria-valuenow={progress}
          aria-valuemin={0}
          aria-valuemax={100}
        >
          <div
            className="h-full rounded-full bg-lagoon-bright transition-[width] duration-500"
            style={{ width: `${Math.max(progress, 3)}%` }}
          />
        </div>
        {legendary ? (
          <span
            className="inline-flex items-center gap-1 text-lg font-bold text-mango-fg"
            aria-label={`${mistakesLeft} ${mistakesLeft === 1 ? "mistake" : "mistakes"} left`}
          >
            <CrownIcon size={24} />
            {mistakesLeft}
          </span>
        ) : (
          <span
            className="inline-flex items-center gap-1 text-lg font-bold text-gumamela-fg"
            aria-label={`${hearts} hearts`}
          >
            <HeartIcon size={24} />
            {hearts}
          </span>
        )}
      </header>

      <main className="mx-auto w-full max-w-2xl flex-1 px-5 pb-56 pt-8 sm:pt-12">
        {/* Always mounted, so a screen reader announces the text once when it appears. */}
        <div role="status" className="empty:hidden">
          {!online && (
            <p className="mb-4 rounded-2xl bg-mango-soft p-3 font-bold text-mango-fg">
              You’re offline. We’ll carry on when you’re back.
            </p>
          )}
        </div>
        {session.kind === "legendary" && (
          <p className="mb-6 font-bold text-mango-fg">
            Legendary · {session.unitTitle}. No hints, up to {LEGENDARY_MAX_MISTAKES} mistakes.
          </p>
        )}
        {phase === "starting" && (
          <p className="text-ink-soft">
            {legendary
              ? "Getting your Legendary run ready…"
              : practice
                ? "Picking exercises to practise…"
                : "Getting your lesson ready…"}
          </p>
        )}
        {phase === "error" && (
          <div role="alert" className="space-y-4 rounded-3xl bg-gumamela-soft p-6">
            <p className="font-bold text-gumamela-fg">{error}</p>
            <Link href="/learn" className="font-bold text-lagoon-fg underline">
              Back to the path
            </Link>
          </div>
        )}
        {step?.kind === "card" && phase !== "starting" && phase !== "error" && (
          <div key={`${step.card.slug}-${round}`}>
            <GrammarCardView card={step.card} onDone={dismissCard} />
          </div>
        )}
        {current && phase !== "starting" && phase !== "error" && (
          <div key={`${current.id}-${round}`} data-exercise-id={current.id}>
            <div className="mb-4 flex gap-2 empty:hidden">
              {chipCards(current.id, cards, exercisePatterns, shown).map((c) => (
                <PatternChip key={c.slug} card={c} />
              ))}
            </div>
            <ExerciseView
              exercise={current}
              locked={locked}
              onChange={setAnswer}
              onMatchSolved={onMatchSolved}
              onSubmit={(a) => void submit(a)}
              wrongCells={phase === "feedback" ? (feedback?.wrongCells ?? null) : null}
            />
          </div>
        )}
      </main>

      {step?.kind !== "card" && (
        <Footer
          phase={phase}
          feedback={feedback}
          canCheck={answer !== null && current?.type !== "match_pairs"}
          onCheck={() => void submit(answer)}
          onContinue={() => void advance()}
          onRetry={retry}
          isMatch={current?.type === "match_pairs"}
          // A Legendary run explains its answers at the end, once it is over (the server refuses until then).
          explain={feedback && !feedback.skipped && current?.type !== "match_pairs" && !legendary ? graded : null}
        />
      )}

      <dialog ref={quitRef} className="m-auto max-w-sm rounded-3xl border-2 border-line p-6 backdrop:bg-ink/40">
        <h2 className="font-display text-2xl">
          {legendary ? "Quit the Legendary run?" : practice ? "Stop practising?" : "Quit this lesson?"}
        </h2>
        <p className="mt-2 text-ink-soft">
          {legendary
            ? "This run ends here. You can start a new one from the path at any time."
            : practice
              ? "You won’t get the XP or the heart for this session."
              : "You’ll lose your progress in this lesson. Hearts you’ve lost stay lost."}
        </p>
        <div className="mt-6 grid gap-3">
          <Button onClick={() => quitRef.current?.close()}>Keep learning</Button>
          <Button
            variant="secondary"
            onClick={() => {
              leaving.current = true;
              router.push("/learn");
            }}
          >
            {legendary ? "Quit the run" : practice ? "Stop practising" : "Quit lesson"}
          </Button>
        </div>
      </dialog>
    </div>
  );
}

function Footer({
  phase,
  feedback,
  canCheck,
  onCheck,
  onContinue,
  onRetry,
  isMatch,
  explain,
}: {
  phase: Phase;
  feedback: AnswerFeedback | null;
  canCheck: boolean;
  onCheck: () => void;
  onContinue: () => void;
  onRetry: () => void;
  isMatch: boolean;
  /** The graded Check to explain, or null when there is nothing to explain. */
  explain: ExplainTarget | null;
}) {
  if (phase === "connection_lost") {
    return (
      <div className="fixed inset-x-0 bottom-0 border-t-2 border-gumamela/40 bg-gumamela-soft pb-[env(safe-area-inset-bottom)]">
        <div className="mx-auto flex max-w-3xl flex-col gap-4 px-5 py-5 sm:flex-row sm:items-center sm:justify-between sm:px-6">
          <p role="alert" className="font-bold text-gumamela-fg">
            Connection lost. Your answer is safe: retry when you’re back online.
          </p>
          <Button onClick={onRetry} className="sm:min-w-40" autoFocus>
            Retry
          </Button>
        </div>
      </div>
    );
  }
  if (phase === "feedback" && feedback) {
    const good = feedback.correct;
    return (
      <div
        className={`fixed inset-x-0 bottom-0 animate-sheet-up border-t-2 pb-[env(safe-area-inset-bottom)] ${good ? "border-lagoon-bright/40 bg-lagoon-soft" : "border-gumamela/40 bg-gumamela-soft"}`}
      >
        <div className="mx-auto flex max-w-3xl flex-col gap-4 px-5 py-5 sm:flex-row sm:items-center sm:justify-between sm:px-6">
          {/* Only the verdict is the live region: the Explain disclosure beside it announces its own text,
              so opening it doesn't make a screen reader re-read the whole sheet. */}
          <div className="min-w-0 flex-1">
            <div role="status" aria-live="polite" className="flex items-start gap-3">
              <span className={`mt-0.5 rounded-full p-1.5 text-white ${good ? "bg-lagoon-bright" : "bg-gumamela"}`}>
                {good ? <CheckIcon size={22} /> : <CloseIcon size={22} />}
              </span>
              <div className="min-w-0 flex-1">
                <p className={`font-display text-2xl ${good ? "text-lagoon-fg" : "text-gumamela-fg"}`}>
                  {feedback.skipped
                    ? "No problem, we’ll practise speaking later."
                    : good
                      ? feedback.typo
                        ? "Almost perfect!"
                        : "Magaling!"
                      : isMatch
                        ? "Not quite"
                        : "Correct answer:"}
                </p>
                {good && feedback.typo && (
                  <p className="text-lagoon-fg">Watch the spelling: {feedback.correctAnswer}</p>
                )}
                {!good && !isMatch && (
                  <p lang="tl" className="text-lg font-bold text-gumamela-fg">
                    {feedback.correctAnswer}
                  </p>
                )}
                {!good && feedback.explanation && <p className="mt-1 text-ink">{feedback.explanation}</p>}
                {!good && feedback.outOfHearts && (
                  <p className="mt-1 font-bold text-gumamela-fg">That was your last heart.</p>
                )}
                {!good && typeof feedback.mistakesLeft === "number" && (
                  <p className="mt-1 font-bold text-gumamela-fg">
                    {feedback.outOfMistakes
                      ? "That was one mistake too many. The run is over."
                      : feedback.mistakesLeft === 0
                        ? "No mistakes left: the next one ends the run."
                        : `${feedback.mistakesLeft} ${feedback.mistakesLeft === 1 ? "mistake" : "mistakes"} left.`}
                  </p>
                )}
              </div>
            </div>
            {explain && (
              <div className="pl-12">
                <ExplainAnswer
                  key={explain.requestId}
                  target={explain}
                  shownNote={good ? null : feedback.explanation}
                />
              </div>
            )}
          </div>
          <Button variant={good ? "primary" : "danger"} onClick={onContinue} className="sm:min-w-40" autoFocus>
            Continue
          </Button>
        </div>
      </div>
    );
  }
  return (
    <div className="fixed inset-x-0 bottom-0 border-t-2 border-line bg-surface pb-[env(safe-area-inset-bottom)]">
      <div className="mx-auto flex max-w-3xl justify-end px-5 py-5 sm:px-6">
        {isMatch ? (
          <p className="py-3 text-ink-soft">Tap a word, then its meaning.</p>
        ) : (
          <Button
            onClick={onCheck}
            disabled={!canCheck || phase !== "answering"}
            className="w-full sm:w-auto sm:min-w-40"
          >
            {phase === "checking" ? "Checking…" : phase === "finishing" ? "Saving…" : "Check"}
          </Button>
        )}
      </div>
    </div>
  );
}
