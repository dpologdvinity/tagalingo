/**
 * End-of-lesson screens (rendered inside the client LessonPlayer): results (lessons, practice and passed
 * Legendary runs) and out-of-hearts. The results screen celebrates: the fanfare, confetti and any
 * achievement unlocks (`celebrationFor` decides what; motion and sound both honour the learner's settings).
 */
import type { Route } from "next";
import Link from "next/link";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { celebrationFor } from "@/lib/game/celebrations";
import type { SoundName } from "@/lib/sound";
import type { LessonResult } from "@/server/lessons";
import { Confetti } from "@/components/confetti";
import { BoltIcon, GemIcon, HeartIcon, StarIcon, SunIcon } from "@/components/icons";
import { GoalRing, useHeartCountdown } from "@/components/stats";
import { Tala } from "@/components/tala";
import { ButtonLink } from "@/components/ui";
import { useSound } from "@/components/use-sound";

/** Counts up to `to` once, unless the learner prefers reduced motion. */
function useCountUp(to: number, ms = 900) {
  // Only ever rendered client-side (after a lesson ends), so reading matchMedia here is safe.
  const [reduced] = useState(
    () => typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches,
  );
  const [value, setValue] = useState(() => (reduced ? to : 0));
  useEffect(() => {
    if (reduced) return;
    const start = performance.now();
    let frame = 0;
    const tick = (t: number) => {
      const p = Math.min(1, (t - start) / ms);
      setValue(Math.round(to * (1 - Math.pow(1 - p, 3))));
      if (p < 1) frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [to, ms, reduced]);
  return reduced ? to : value;
}

/** Gem lines under the XP breakdown, the reason a lesson paid nothing, and a nudge to claim ready quests. */
function GemRows({ result }: { result: LessonResult }) {
  const { gems, questsReady } = result;
  const note =
    result.kind === "PRACTICE"
      ? gems.lines.length === 0
        ? "Practice earns gems through quests"
        : null
      : gems.repeat
        ? gems.lines.length === 0
          ? "No gems for a repeat today"
          : "No other gems for a repeat today"
        : gems.capped
          ? "Daily lesson gems reached"
          : null;
  if (gems.lines.length === 0 && !note && questsReady === 0) return null;
  return (
    <div className="w-full space-y-1 text-left">
      <ul className="space-y-1">
        {gems.lines.map((line) => (
          <li key={line.label} className="flex justify-between rounded-xl px-3 py-1.5 odd:bg-seaglass">
            <span>{line.label}</span>
            <span className="inline-flex items-center gap-1 font-bold text-lagoon-fg">
              <GemIcon size={16} className="text-lagoon-bright" />+{line.amount} gems
            </span>
          </li>
        ))}
      </ul>
      {note && <p className="px-3 text-ink-soft">{note}</p>}
      {questsReady > 0 && (
        <p className="px-3 font-bold">
          <Link href="/learn#quests" className="text-lagoon-fg hover:underline">
            {questsReady} {questsReady === 1 ? "quest" : "quests"} ready to claim
          </Link>
        </p>
      )}
    </div>
  );
}

/** Milliseconds between the fanfare and the sparkle that follows it. */
const SPARKLE_DELAY_MS = 900;

/** Unlock cards: one per achievement tier this completion reached, with its gems. */
export function AchievementUnlocks({ unlocked }: { unlocked: LessonResult["achievements"] }) {
  if (unlocked.length === 0) return null;
  return (
    // A live region, so the unlock is read out along with the rest of the results.
    <section aria-labelledby="achievements-unlocked" role="status" className="w-full space-y-2 text-left">
      <h2 id="achievements-unlocked" className="font-display text-2xl">
        {unlocked.length === 1 ? "Achievement unlocked!" : "Achievements unlocked!"}
      </h2>
      <ul className="space-y-2">
        {unlocked.map((a) => (
          <li
            key={`${a.key}:${a.tier}`}
            className="flex items-center gap-3 rounded-2xl border-2 border-mango bg-mango-soft p-3"
          >
            <StarIcon size={32} className="shrink-0 text-mango-fg" />
            <span className="min-w-0 flex-1">
              <span className="block font-bold">{a.title}</span>
              <span className="text-sm text-ink-soft">Tier {a.tier}</span>
            </span>
            <span className="inline-flex items-center gap-1 font-bold text-lagoon-fg">
              <GemIcon size={16} className="text-lagoon-bright" />+{a.gems} gems
            </span>
          </li>
        ))}
      </ul>
      <Link href="/achievements" className="inline-block font-bold text-lagoon-fg hover:underline">
        See all achievements
      </Link>
    </section>
  );
}

/** The results heading and the line under it. */
function headline(result: LessonResult): { title: string; note: string } {
  if (result.kind === "LEGENDARY")
    return {
      title: "Legendary!",
      note: result.legendary?.firstPass
        ? "This unit is Legendary now: its stops shine gold on the path."
        : "Legendary again. The XP is paid on a unit’s first pass.",
    };
  return {
    title: result.kind === "PRACTICE" ? "Practice complete!" : "Lesson complete!",
    note: result.mistakes === 0 ? "Not a single mistake. Ang galing mo!" : "Every answer right in the end. Good work.",
  };
}

export function LessonResults({
  result,
  total,
  soundEffects,
  children,
}: {
  result: LessonResult;
  total: number;
  soundEffects: boolean;
  /** Extra sections under the rewards (a Legendary run's missed answers). */
  children?: ReactNode;
}) {
  const celebration = celebrationFor(result);
  const play = useSound(soundEffects);
  const soundKey = celebration.sounds.join(",");
  useEffect(() => {
    // Sounds are staggered; cleanup cancels pending ones, so React's double-run of effects in development
    // plays each exactly once.
    const timers = soundKey
      .split(",")
      .map((name, i) => setTimeout(() => play(name as SoundName), i * SPARKLE_DELAY_MS));
    return () => timers.forEach(clearTimeout);
  }, [soundKey, play]);
  // The player tree was just replaced, so focus would fall to <body>: put it on the heading, which
  // reads out the result.
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    heading.current?.focus();
  }, []);
  const xp = useCountUp(result.xp.total + result.boostBonus);
  const accuracy = Math.round((total / (total + result.mistakes)) * 100);
  const { title, note } = headline(result);
  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col items-center justify-center gap-8 px-5 py-10 text-center">
      {celebration.confetti && <Confetti />}
      <Tala size={132} mood="cheer" className="animate-hop" />
      <div>
        <h1 ref={heading} tabIndex={-1} className="font-display text-4xl text-lagoon-fg outline-none">
          {title}
        </h1>
        <p className="mt-1 text-lg text-ink-soft">{note}</p>
      </div>

      <dl className="grid w-full grid-cols-3 gap-3">
        <div className="rounded-2xl border-2 border-mango bg-mango-soft p-3">
          <dt className="text-sm font-bold text-mango-fg">XP earned</dt>
          <dd className="mt-1 inline-flex items-center gap-1 font-display text-3xl">
            <BoltIcon size={22} className="text-mango" />
            {xp}
          </dd>
        </div>
        <div className="rounded-2xl border-2 border-lagoon-bright bg-lagoon-soft p-3">
          <dt className="text-sm font-bold text-lagoon-fg">Accuracy</dt>
          <dd className="mt-1 font-display text-3xl">{accuracy}%</dd>
        </div>
        <div className="rounded-2xl border-2 border-line bg-surface p-3">
          <dt className="text-sm font-bold text-ink-soft">Streak</dt>
          <dd className="mt-1 inline-flex items-center gap-1 font-display text-3xl">
            <SunIcon size={22} className="text-mango" />
            {result.streak}
          </dd>
        </div>
      </dl>

      <ul className="w-full space-y-1 text-left">
        {result.xp.breakdown.map((b) => (
          <li key={b.label} className="flex justify-between rounded-xl px-3 py-1.5 odd:bg-seaglass">
            <span>{b.label}</span>
            <span className="font-bold">+{b.amount} XP</span>
          </li>
        ))}
        {result.boostBonus > 0 && (
          <li className="flex justify-between rounded-xl px-3 py-1.5 odd:bg-seaglass">
            <span className="inline-flex items-center gap-1.5 text-mango-fg">
              <BoltIcon size={16} className="text-mango" />
              2× XP boost
            </span>
            <span className="font-bold">+{result.boostBonus} XP</span>
          </li>
        )}
        {result.heartsRestored > 0 && (
          <li className="flex justify-between rounded-xl px-3 py-1.5 odd:bg-seaglass">
            <span>Heart won back</span>
            <span className="inline-flex items-center gap-1 font-bold text-gumamela-fg">
              +{result.heartsRestored} <HeartIcon size={16} />
            </span>
          </li>
        )}
      </ul>

      <GemRows result={result} />
      <AchievementUnlocks unlocked={result.achievements} />
      {children}

      <div className="flex items-center gap-4 rounded-3xl border-2 border-line bg-surface p-4 text-left">
        <GoalRing xp={result.todayXp} goal={result.dailyGoalXp} size={72} />
        <p className="font-bold">
          {result.goalJustReached
            ? "Daily goal reached! See you tomorrow."
            : result.todayXp >= result.dailyGoalXp
              ? "Daily goal already done. Extra practice counts too."
              : `${result.dailyGoalXp - result.todayXp} XP left for today’s goal.`}
          {result.streakExtended && (
            <span className="mt-1 block font-normal text-ink-soft">
              {result.streak === 1 ? "You started a streak." : `Your streak is now ${result.streak} days.`}
            </span>
          )}
        </p>
      </div>

      <ButtonLink href="/learn" className="w-full">
        Continue
      </ButtonLink>
    </main>
  );
}

export function ReviewCaughtUp() {
  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col items-center justify-center gap-4 px-5 text-center">
      <h1 className="font-display text-3xl">You’re caught up on spaced review</h1>
      <p className="text-ink-soft">Keep learning. Exercises from finished lessons come back when they’re due.</p>
      <ButtonLink href="/learn">Back to the path</ButtonLink>
    </main>
  );
}

export function OutOfHearts({ nextHeartAt, practiceHref }: { nextHeartAt: string | null; practiceHref: Route | null }) {
  const countdown = useHeartCountdown(nextHeartAt);
  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col items-center justify-center gap-6 px-5 text-center">
      <Tala size={120} mood="sad" />
      <div>
        <h1 className="font-display text-4xl">You’re out of hearts</h1>
        <p className="mt-2 text-lg text-ink-soft">
          Hearts come back on their own, one every half hour. Finishing a practice session wins one back straight away.
          {countdown && (
            <>
              {" "}
              Your next one arrives in <strong className="text-gumamela-fg">{countdown}</strong>.
            </>
          )}
        </p>
      </div>
      <p className="inline-flex items-center gap-1 text-gumamela-fg" aria-hidden>
        {Array.from({ length: 5 }, (_, i) => (
          <HeartIcon key={i} size={28} className={i === 0 && countdown === null ? "" : "opacity-25"} />
        ))}
      </p>
      {practiceHref && (
        <ButtonLink href={practiceHref} className="w-full">
          Practise to win back a heart
        </ButtonLink>
      )}
      <ButtonLink href="/learn" variant={practiceHref ? "secondary" : "primary"} className="w-full">
        Back to the path
      </ButtonLink>
    </main>
  );
}
