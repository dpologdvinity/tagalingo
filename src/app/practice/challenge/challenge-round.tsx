"use client";
/**
 * The speed round screen: intro, the timed board, and results. The board is two columns of tiles (Tagalog
 * and English); pick one on each side to match. Plain buttons, so Tab, Enter and Space work and focus is
 * visible. The clock is shown for sighted learners only: assistive tech hears the start and the last ten
 * seconds through one polite status line, never a tick per second. The score is sent to the server when
 * time is up; the server judges it (see `server/challenge`), so this screen is only the game.
 */
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { finishChallengeAction, startChallengeAction } from "@/app/actions/challenge";
import { Confetti } from "@/components/confetti";
import { BoltIcon } from "@/components/icons";
import { AchievementUnlocks } from "@/components/player/lesson-screens";
import { Tala } from "@/components/tala";
import { Button, ButtonLink } from "@/components/ui";
import { useSound } from "@/components/use-sound";
import { CHALLENGE } from "@/lib/game/challenge";
import { dealBoard, matchOnBoard, type Board } from "@/lib/game/challenge-board";
import { rng } from "@/lib/random";
import type { RoundResult } from "@/server/challenge";

type Phase =
  | { name: "intro"; error: string | null }
  | { name: "starting" }
  | { name: "playing" }
  | { name: "saving" }
  | { name: "done"; result: RoundResult }
  | { name: "failed"; message: string };

/** Seconds left at which assistive tech is told the round is nearly over. */
const WARNING_SECONDS = 10;
const TICK_MS = 200;

const tile = (active: boolean, shaking: boolean) =>
  `w-full rounded-2xl border-2 px-3 py-3.5 text-lg font-bold transition-colors ${
    shaking
      ? "animate-shake border-gumamela bg-gumamela-soft text-gumamela"
      : active
        ? "border-lagoon-bright bg-lagoon-soft text-lagoon"
        : "border-line bg-surface shadow-press"
  }`;

export function ChallengeRound({
  best,
  canPlay,
  seconds,
  soundEffects,
}: {
  best: number;
  canPlay: boolean;
  seconds: number;
  soundEffects: boolean;
}) {
  const play = useSound(soundEffects);
  const [phase, setPhase] = useState<Phase>({ name: "intro", error: null });
  const [board, setBoard] = useState<Board | null>(null);
  const [score, setScore] = useState(0);
  const [msLeft, setMsLeft] = useState(seconds * 1000);
  const [announce, setAnnounce] = useState("");
  const [left, setLeft] = useState<string | null>(null);
  const [right, setRight] = useState<string | null>(null);
  const [wrong, setWrong] = useState<[string, string] | null>(null);
  const round = useRef<{ id: string; deadline: number; warned: boolean; score: number } | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);

  const finish = useCallback(async () => {
    const current = round.current;
    if (!current) return;
    round.current = null;
    setPhase({ name: "saving" });
    setAnnounce("Time's up.");
    const result = await finishChallengeAction(current.id, current.score);
    if (!result.ok) return setPhase({ name: "failed", message: result.message });
    if (result.data.newBest) play("unlock");
    play("complete");
    setPhase({ name: "done", result: result.data });
  }, [play]);

  const start = async () => {
    setPhase({ name: "starting" });
    const started = await startChallengeAction();
    if (!started.ok) return setPhase({ name: "intro", error: started.message });
    const { roundId, durationMs, words } = started.data;
    setBoard(dealBoard(words, CHALLENGE.boardSize, rng(Math.floor(Math.random() * 2 ** 32))));
    setScore(0);
    setLeft(null);
    setRight(null);
    setMsLeft(durationMs);
    // The clock starts once the words are here, which is after the server's start: an honest finish is never early.
    round.current = { id: roundId, deadline: performance.now() + durationMs, warned: false, score: 0 };
    setAnnounce(`Round started. ${Math.round(durationMs / 1000)} seconds.`);
    setPhase({ name: "playing" });
  };

  const playing = phase.name === "playing";
  useEffect(() => {
    if (!playing) return;
    const id = setInterval(() => {
      const current = round.current;
      if (!current) return;
      const remaining = Math.max(0, current.deadline - performance.now());
      setMsLeft(remaining);
      if (!current.warned && remaining <= WARNING_SECONDS * 1000 && remaining > 0 && seconds > WARNING_SECONDS) {
        current.warned = true;
        setAnnounce(`${WARNING_SECONDS} seconds left.`);
      }
      if (remaining <= 0) void finish();
    }, TICK_MS);
    return () => clearInterval(id);
  }, [playing, finish, seconds]);

  useEffect(() => {
    if (phase.name === "done" || phase.name === "failed") heading.current?.focus();
  }, [phase.name]);

  useEffect(() => {
    if (!wrong) return;
    const t = setTimeout(() => setWrong(null), 400);
    return () => clearTimeout(t);
  }, [wrong]);

  /** Select a tile on one side; once both sides are chosen the pair is checked at once. */
  const pick = (side: "tl" | "en", id: string) => {
    if (!board || !round.current) return;
    const tl = side === "tl" ? id : left;
    const en = side === "en" ? id : right;
    if (!tl || !en) {
      if (side === "tl") setLeft(id);
      else setRight(id);
      return;
    }
    setLeft(null);
    setRight(null);
    const next = matchOnBoard(board, tl, en);
    if (next.matched) {
      round.current.score += 1;
      setScore(round.current.score);
      setBoard(next.board);
      play("correct");
    } else {
      setWrong([tl, en]);
      play("wrong");
    }
  };

  const shown = Math.ceil(msLeft / 1000);

  if (phase.name === "intro" || phase.name === "starting") {
    return (
      <main className="mx-auto flex min-h-dvh max-w-md flex-col items-center justify-center gap-6 px-5 py-10 text-center">
        <Tala size={110} mood="cheer" />
        <div>
          <h1 className="font-display text-4xl text-lagoon">Speed round</h1>
          <p className="mt-2 text-lg text-ink-soft">
            Match as many words with their meanings as you can in {seconds} seconds. Every two pairs earn 1 XP (up to{" "}
            {CHALLENGE.maxXp} a round, for the first {CHALLENGE.xpRoundsPerDay} rounds each day).
          </p>
          {best > 0 && <p className="mt-2 font-bold">Your best: {best} pairs</p>}
        </div>
        {!canPlay && (
          <p className="rounded-2xl border-2 border-line bg-surface p-3 text-ink-soft">
            Finish a few lessons first: a round needs at least {CHALLENGE.minWords} words you have learned.
          </p>
        )}
        {phase.name === "intro" && phase.error && (
          <p role="alert" className="font-bold text-gumamela">
            {phase.error}
          </p>
        )}
        <Button onClick={start} disabled={!canPlay || phase.name === "starting"} className="w-full">
          {phase.name === "starting" ? "Getting ready…" : "Start"}
        </Button>
        <ButtonLink href="/learn" variant="secondary" className="w-full">
          Back to the path
        </ButtonLink>
      </main>
    );
  }

  if (phase.name === "failed") {
    return (
      <main className="mx-auto flex min-h-dvh max-w-md flex-col items-center justify-center gap-6 px-5 text-center">
        <h1 ref={heading} tabIndex={-1} className="font-display text-3xl outline-none">
          This round wasn’t saved
        </h1>
        <p role="alert" className="text-lg text-ink-soft">
          {phase.message}
        </p>
        <Button onClick={() => setPhase({ name: "intro", error: null })} className="w-full">
          Try again
        </Button>
        <ButtonLink href="/learn" variant="secondary" className="w-full">
          Back to the path
        </ButtonLink>
      </main>
    );
  }

  if (phase.name === "done") {
    const r = phase.result;
    return (
      <main className="mx-auto flex min-h-dvh max-w-md flex-col items-center justify-center gap-6 px-5 py-10 text-center">
        {r.newBest && <Confetti />}
        <Tala size={120} mood="cheer" className="animate-hop" />
        <div>
          <h1 ref={heading} tabIndex={-1} className="font-display text-4xl text-lagoon outline-none">
            {r.newBest ? "New best!" : "Time’s up!"}
          </h1>
          <p className="mt-1 text-lg text-ink-soft">
            {r.newBest
              ? r.previousBest > 0
                ? `You beat your old best of ${r.previousBest}.`
                : "That’s your first score. Now beat it."
              : r.previousBest > 0
                ? `Your best is ${r.previousBest}.`
                : "Play again to set a score."}
          </p>
        </div>
        <dl className="grid w-full grid-cols-2 gap-3">
          <div className="rounded-2xl border-2 border-lagoon-bright bg-lagoon-soft p-3">
            <dt className="text-sm font-bold text-lagoon">Pairs matched</dt>
            <dd className="mt-1 font-display text-3xl">{r.score}</dd>
          </div>
          <div className="rounded-2xl border-2 border-mango bg-mango-soft p-3">
            <dt className="text-sm font-bold text-mango-deep">XP earned</dt>
            <dd className="mt-1 inline-flex items-center gap-1 font-display text-3xl">
              <BoltIcon size={22} className="text-mango" />
              {r.xp + r.boostBonus}
            </dd>
          </div>
        </dl>
        {r.boostBonus > 0 && (
          <p className="inline-flex items-center gap-1.5 font-bold text-mango-deep">
            <BoltIcon size={16} className="text-mango" />
            2× XP boost: +{r.boostBonus} XP
          </p>
        )}
        {r.capped && (
          <p className="text-sm text-ink-soft">That score was faster than anyone can tap, so it was lowered.</p>
        )}
        {r.xpLimitReached && (
          <p className="text-ink-soft">
            You have played {CHALLENGE.xpRoundsPerDay} XP rounds today. More rounds still count for your best.
          </p>
        )}
        <AchievementUnlocks unlocked={r.achievements} />
        <Button onClick={() => setPhase({ name: "intro", error: null })} className="w-full">
          Play again
        </Button>
        <ButtonLink href="/learn" variant="secondary" className="w-full">
          Back to the path
        </ButtonLink>
      </main>
    );
  }

  // playing or saving: the board stays on screen, disabled once the time is up
  const over = phase.name === "saving";
  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col gap-5 px-5 py-6">
      <header className="flex items-center justify-between gap-3">
        <Link href="/learn" className="font-bold text-lagoon hover:underline">
          Quit
        </Link>
        <h1 className="font-display text-2xl">Speed round</h1>
        {/* Sighted learners watch the clock; assistive tech gets the status line below instead. */}
        <span aria-hidden className="font-display text-3xl tabular-nums text-lagoon">
          {shown}
        </span>
      </header>
      <div aria-hidden className="h-2.5 overflow-hidden rounded-full bg-line">
        <div
          className="h-full rounded-full bg-lagoon-bright"
          style={{ width: `${Math.min(100, (msLeft / (seconds * 1000)) * 100)}%` }}
        />
      </div>
      <p role="status" className="sr-only">
        {announce}
      </p>
      <p className="font-bold">
        Pairs: <span data-testid="challenge-score">{score}</span>
      </p>
      {board && (
        <div className="grid grid-cols-2 gap-3">
          <div className="grid content-start gap-3">
            {board.left.map((w) => (
              <button
                key={w.id}
                type="button"
                lang="tl"
                disabled={over}
                aria-pressed={left === w.id}
                onClick={() => pick("tl", w.id)}
                className={tile(left === w.id, wrong?.[0] === w.id)}
              >
                {w.tagalog}
              </button>
            ))}
          </div>
          <div className="grid content-start gap-3">
            {board.right.map((w) => (
              <button
                key={w.id}
                type="button"
                disabled={over}
                aria-pressed={right === w.id}
                onClick={() => pick("en", w.id)}
                className={tile(right === w.id, wrong?.[1] === w.id)}
              >
                {w.english}
              </button>
            ))}
          </div>
        </div>
      )}
      {over && <p className="text-center font-bold text-ink-soft">Saving your score…</p>}
    </main>
  );
}
