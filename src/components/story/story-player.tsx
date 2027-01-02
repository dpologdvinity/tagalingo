"use client";
/**
 * The story reader: lines appear one at a time (Continue), and every few lines a question stops the story
 * until it is answered right. A wrong answer is retried as often as needed: stories have no hearts. The
 * server starts the read, grades every answer and pays XP on completion; this is only a view.
 *
 * Accessibility: each new line is announced through one polite live region (not the transcript itself, so
 * its buttons aren't read out), question feedback through one status region in the footer, and focus moves
 * to a question when it appears and to Continue once it is answered. Everything is a native button, radio or
 * link, so the reader works from the keyboard; keys 1-4 pick an option, as in lessons.
 *
 * A dropped connection is not fatal: the call is retried once, then a Retry button re-sends it with the same
 * request id (the server grades once and replays a completion's stored result).
 */
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { completeStoryAction, startStoryAction, storyAnswerAction } from "@/app/actions/stories";
import { CheckIcon, CloseIcon } from "@/components/icons";
import { LessonResults } from "@/components/player/lesson-screens";
import { Button } from "@/components/ui";
import { useSound } from "@/components/use-sound";
import type { ClientStoryStep } from "@/lib/content/story-client-view";
import { CONNECTION_LOST, callResilient } from "@/lib/resilient-call";
import type { LessonResult } from "@/server/lessons";
import type { StartedStory, StoryFeedback, StoryHeader } from "@/server/stories";
import { StoryLine, withHues, type Speaker } from "./story-line";
import { StoryQuestionView } from "./story-questions";

type Phase = "starting" | "reading" | "checking" | "finishing" | "connection_lost" | "done" | "error";
type Pending = { kind: "answer"; step: number; value: unknown; requestId: string } | { kind: "complete" };
type Revealed = { tl: string; en: string };

const isQuestion = (s: ClientStoryStep | undefined): s is Exclude<ClientStoryStep, { type: "line" }> =>
  !!s && s.type !== "line";

/** What a screen reader hears when a line appears: who says it, then the line. */
function announce(step: ClientStoryStep | undefined, speakers: readonly Speaker[], revealed?: Revealed): string {
  const line =
    step?.type === "line"
      ? step
      : revealed && step && "speaker" in step
        ? { ...revealed, speaker: step.speaker }
        : null;
  if (!line) return "";
  const who = speakers.find((s) => s.id === line.speaker)?.name ?? "Narrator";
  return `${who}: ${line.tl}`;
}

export function StoryPlayer({ story, soundEffects }: { story: StoryHeader; soundEffects: boolean }) {
  const play = useSound(soundEffects);
  const router = useRouter();
  const [phase, setPhase] = useState<Phase>("starting");
  const [error, setError] = useState<string | null>(null);
  const [data, setData] = useState<StartedStory | null>(null);
  const [glosses, setGlosses] = useState<Record<string, string>>({});
  const [at, setAt] = useState(0);
  const [revealed, setRevealed] = useState<Record<number, Revealed>>({});
  const [solved, setSolved] = useState<ReadonlySet<number>>(new Set());
  const [answer, setAnswer] = useState<unknown | null>(null);
  const [feedback, setFeedback] = useState<StoryFeedback | null>(null);
  const [result, setResult] = useState<LessonResult | null>(null);
  const [spoken, setSpoken] = useState("");
  const pending = useRef<Pending | null>(null);
  const question = useRef<HTMLDivElement>(null);
  const continueButton = useRef<HTMLButtonElement>(null);
  const latest = useRef<HTMLLIElement>(null);

  const steps = useMemo(() => data?.story.steps ?? [], [data]);
  const speakers = useMemo(() => withHues(data?.story.speakers ?? []), [data]);
  const current = steps[at];
  const waiting = isQuestion(current) && !solved.has(at);
  const questions = steps.filter((s) => s.type !== "line").length;

  // Start exactly one read per mount (StrictMode runs effects twice in development).
  const started = useRef(false);
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    startStoryAction(story.slug).then((r) => {
      if (!r.ok) {
        setError(r.message);
        setPhase("error");
        return;
      }
      setData(r.data);
      setGlosses(r.data.glosses);
      setSpoken(announce(r.data.story.steps[0], withHues(r.data.story.speakers)));
      setPhase("reading");
    });
  }, [story.slug]);

  // A new question takes focus; an answered one hands it to Continue. A new line keeps focus on Continue.
  useEffect(() => {
    if (phase !== "reading") return;
    // A question scrolls to the top (the fixed footer would hide its options); a line scrolls just into view.
    if (waiting) {
      question.current?.focus({ preventScroll: true });
      question.current?.scrollIntoView({ block: "start" });
    } else {
      continueButton.current?.focus({ preventScroll: true });
      latest.current?.scrollIntoView({ block: "nearest" });
    }
  }, [at, waiting, phase]);

  const send = useCallback(
    async (p: Pending) => {
      if (!data) return;
      pending.current = p;
      if (p.kind === "answer") {
        setPhase("checking");
        // Empty the status region while checking, so a second wrong answer in a row is announced again.
        setFeedback(null);
        const r = await callResilient(() => storyAnswerAction(data.attemptId, p.step, p.value, p.requestId));
        if (r === CONNECTION_LOST) return setPhase("connection_lost");
        pending.current = null;
        if (!r.ok) {
          setError(r.message);
          return setPhase("error");
        }
        setFeedback(r.data);
        play(r.data.correct ? "correct" : "wrong");
        if (r.data.correct) {
          setSolved((s) => new Set(s).add(p.step));
          const line = r.data.line;
          if (line) {
            setRevealed((v) => ({ ...v, [p.step]: { tl: line.tl, en: line.en } }));
            setGlosses((g) => ({ ...g, ...line.glosses }));
            setSpoken(announce(steps[p.step], speakers, line));
          }
        }
        return setPhase("reading");
      }
      setPhase("finishing");
      const r = await callResilient(() => completeStoryAction(data.attemptId), { timeoutMs: 15_000 });
      if (r === CONNECTION_LOST) return setPhase("connection_lost");
      pending.current = null;
      if (!r.ok) {
        setError(r.message);
        return setPhase("error");
      }
      setResult(r.data);
      setPhase("done");
      router.refresh();
    },
    [data, play, router, speakers, steps],
  );

  const check = () => {
    if (answer === null) return;
    void send({ kind: "answer", step: at, value: answer, requestId: crypto.randomUUID() });
  };

  const next = () => {
    setFeedback(null);
    setAnswer(null);
    if (at >= steps.length - 1) return void send({ kind: "complete" });
    setAt(at + 1);
    setSpoken(announce(steps[at + 1], speakers));
  };

  if (phase === "done" && result)
    return <LessonResults result={result} total={questions} soundEffects={soundEffects} />;

  const transcript = steps.slice(0, at + 1).flatMap((step, i) => {
    if (step.type === "line") return [{ i, speaker: step.speaker, tl: step.tl, en: step.en }];
    const line = revealed[i];
    return line && "speaker" in step ? [{ i, speaker: step.speaker, ...line }] : [];
  });
  const progress = steps.length ? Math.round(((at + (waiting ? 0 : 1)) / steps.length) * 100) : 0;

  return (
    <div className="flex min-h-dvh flex-col">
      <header className="sticky top-0 z-10 mx-auto flex w-full max-w-2xl items-center gap-4 bg-seaglass/95 px-5 pb-3 pt-5 backdrop-blur">
        <Link
          href="/stories"
          aria-label="Close the story"
          className="rounded-xl p-1 text-ink-soft hover:bg-seaglass hover:text-ink"
        >
          <CloseIcon />
        </Link>
        <div
          className="h-4 flex-1 overflow-hidden rounded-full bg-line"
          role="progressbar"
          aria-label="Story progress"
          aria-valuenow={progress}
          aria-valuemin={0}
          aria-valuemax={100}
        >
          <div
            className="h-full rounded-full bg-lagoon-bright transition-[width] duration-500"
            style={{ width: `${Math.max(progress, 3)}%` }}
          />
        </div>
      </header>

      <main className="mx-auto w-full max-w-2xl flex-1 px-5 pb-48 pt-4">
        <h1 className="font-display text-3xl sm:text-4xl">
          <span lang="tl">{story.title}</span>
        </h1>
        <p className="text-ink-soft">
          {story.titleEn} · a story from <span lang="tl">{story.unitTitle}</span>
        </p>
        {/* Always mounted, so each new line is read out once (politely) as it appears. */}
        <p aria-live="polite" className="sr-only">
          {spoken}
        </p>

        {phase === "starting" && <p className="mt-6 text-ink-soft">Opening the story…</p>}
        {phase === "error" && (
          <div role="alert" className="mt-6 space-y-4 rounded-3xl bg-gumamela-soft p-6">
            <p className="font-bold text-gumamela-fg">{error}</p>
            <Link href="/stories" className="font-bold text-lagoon-fg underline">
              Back to the stories
            </Link>
          </div>
        )}

        <ol className="mt-6 space-y-6">
          {transcript.map((line, n) => (
            <li
              key={line.i}
              ref={n === transcript.length - 1 ? latest : undefined}
              className="animate-line-in scroll-mb-40"
            >
              <StoryLine
                speaker={speakers.find((s) => s.id === line.speaker) ?? null}
                tl={line.tl}
                en={line.en}
                glosses={glosses}
              />
            </li>
          ))}
        </ol>

        {waiting && current && (
          <div
            ref={question}
            tabIndex={-1}
            aria-label="Question"
            role="group"
            className="mt-8 scroll-mt-20 rounded-3xl border-2 border-mango bg-mango-soft/40 p-4 outline-none sm:p-6"
            data-story-step={at}
          >
            <StoryQuestionView
              key={at}
              question={current}
              speakers={speakers}
              disabled={phase !== "reading"}
              onChange={setAnswer}
              wrongQuotes={feedback?.wrongQuotes ?? undefined}
            />
          </div>
        )}
      </main>

      <footer className="fixed inset-x-0 bottom-0 border-t-2 border-line bg-surface pb-[env(safe-area-inset-bottom)]">
        <div className="mx-auto flex max-w-2xl flex-col gap-3 px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
          {/* The one status region for question feedback: always mounted, so each verdict is announced. */}
          <div role="status" className="min-h-7 flex-1 font-bold">
            {phase === "connection_lost" ? (
              <span className="text-gumamela-fg">
                Connection lost. Your answer is safe: retry when you’re back online.
              </span>
            ) : phase === "finishing" ? (
              <span className="text-ink-soft">Saving your story…</span>
            ) : feedback ? (
              feedback.correct ? (
                <span className="inline-flex items-center gap-2 text-lagoon-fg">
                  <CheckIcon size={22} /> Tama! That’s right.
                </span>
              ) : (
                <span className="inline-flex items-center gap-2 text-gumamela-fg">
                  <CloseIcon size={22} />
                  {feedback.wrongQuotes?.length
                    ? `Not quite: ${feedback.wrongQuotes.length === 1 ? "one line has" : `${feedback.wrongQuotes.length} lines have`} the wrong speaker. Try again.`
                    : "Not quite. Try again."}
                </span>
              )
            ) : null}
          </div>
          {phase === "connection_lost" ? (
            <Button onClick={() => pending.current && void send(pending.current)} className="sm:min-w-40">
              Retry
            </Button>
          ) : waiting ? (
            <Button onClick={check} disabled={answer === null || phase !== "reading"} className="sm:min-w-40">
              {phase === "checking" ? "Checking…" : "Check"}
            </Button>
          ) : (
            <Button ref={continueButton} onClick={next} disabled={phase !== "reading"} className="sm:min-w-40">
              {at >= steps.length - 1 && phase !== "starting" ? "Finish" : "Continue"}
            </Button>
          )}
        </div>
      </footer>
    </div>
  );
}
