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

/** Monotonic milliseconds: the round clock must not follow changes to the wall clock. */
const clock = (): number => performance.now();

/** A fresh 32-bit seed for the board shuffles. */
const randomSeed = (): number => crypto.getRandomValues(new Uint32Array(1))[0]!;

const tile = (active: boolean, shaking: boolean) =>
  `w-full rounded-2xl border-2 px-3 py-3.5 text-lg font-bold transition-colors ${
    shaking
      ? "animate-shake border-gumamela bg-gumamela-soft text-gumamela"
      : active
        ? "border-lagoon-bright bg-lagoon-soft text-lagoon"
        : "border-line bg-surface shadow-press"
  }`;

type Props = { best: number; canPlay: boolean; seconds: number; soundEffects: boolean };

/**
 * The screen plus one polite status line. The line is mounted before anything is written to it (and
 * stays mounted across the intro, board and results), because screen readers ignore text that arrives
 * in the same render that creates a live region.
 */
export function ChallengeRound(props: Props) {
  const [announcement, setAnnouncement] = useState("");
  const repeats = useRef(0);
  // Saying the same words twice in a row ("Not a match.") only re-announces if the text node changes.
  const say = useCallback((text: string) => setAnnouncement(text + (repeats.current++ % 2 ? "\u200b" : "")), []);
  return (
    <>
      <p role="status" className="sr-only">
        {announcement}
      </p>
      <RoundScreen {...props} say={say} />
    </>
  );
}

function RoundScreen({ best, canPlay, seconds, soundEffects, say }: Props & { say: (text: string) => void }) {
  const play = useSound(soundEffects);
  const [phase, setPhase] = useState<Phase>({ name: "intro", error: null });
  const [board, setBoard] = useState<Board | null>(null);
  const [score, setScore] = useState(0);
  const [msLeft, setMsLeft] = useState(seconds * 1000);
  const [left, setLeft] = useState<string | null>(null);
  const [right, setRight] = useState<string | null>(null);
  const [wrong, setWrong] = useState<[string, string] | null>(null);
  const round = useRef<{ id: string; deadline: number; warned: boolean; score: number } | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const firstTile = useRef<HTMLButtonElement>(null);
  const rngRef = useRef<() => number>(() => 0.5);

  const finish = useCallback(async () => {
    const current = round.current;
    if (!current) return;
    round.current = null;
    setPhase({ name: "saving" });
    say("Time's up.");
    const result = await finishChallengeAction(current.id, current.score);
    if (!result.ok) return setPhase({ name: "failed", message: result.message });
    if (result.data.newBest) play("unlock");
    play("complete");
    setPhase({ name: "done", result: result.data });
  }, [play, say]);

  const start = async () => {
    setPhase({ name: "starting" });
    const started = await startChallengeAction();
    if (!started.ok) return setPhase({ name: "intro", error: started.message });
    const { roundId, durationMs, words } = started.data;
    rngRef.current = rng(randomSeed());
    setBoard(dealBoard(words, CHALLENGE.boardSize, rngRef.current));
    setScore(0);
    setLeft(null);
    setRight(null);
    setMsLeft(durationMs);
    // The clock starts once the words are here, which is after the server's start: an honest finish is never early.
    round.current = { id: roundId, deadline: clock() + durationMs, warned: false, score: 0 };
    say(`Round started. ${Math.round(durationMs / 1000)} seconds.`);
    setPhase({ name: "playing" });
  };

  const playing = phase.name === "playing";
  useEffect(() => {
    if (!playing) return;
    const id = setInterval(() => {
      const current = round.current;
      if (!current) return;
      const remaining = Math.max(0, current.deadline - clock());
      setMsLeft(remaining);
      if (!current.warned && remaining <= WARNING_SECONDS * 1000 && remaining > 0 && seconds > WARNING_SECONDS) {
        current.warned = true;
        say(`${WARNING_SECONDS} seconds left.`);
      }
      if (remaining <= 0) void finish();
    }, TICK_MS);
    return () => clearInterval(id);
  }, [playing, finish, seconds, say]);

  // The Start button unmounts when the board appears: put focus on the first tile so keyboard play can begin.
  useEffect(() => {
    if (playing) firstTile.current?.focus();
  }, [playing]);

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
    const next = matchOnBoard(board, tl, en, rngRef.current);
    if (next.matched) {
      round.current.score += 1;
      setScore(round.current.score);
      setBoard(next.board);
      play("correct");
      say(`Match. ${round.current.score} ${round.current.score === 1 ? "pair" : "pairs"}.`);
    } else {
      setWrong([tl, en]);
      play("wrong");
      say("Not a match.");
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
        <p className="text-sm text-ink-soft">
          Speed-round XP counts toward your daily goal, but only lessons keep a streak.
        </p>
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
      <p className="font-bold">
        Pairs: <span data-testid="challenge-score">{score}</span>
      </p>
      {board && (
        <div className="grid grid-cols-2 gap-3">
          <div className="grid content-start gap-3">
            {board.left.map((w, i) => (
              <button
                key={`tl-${i}`}
                ref={i === 0 ? firstTile : undefined}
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
            {board.right.map((w, i) => (
              <button
                key={`en-${i}`}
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
