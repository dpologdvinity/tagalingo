/**
 * Which celebration a finished lesson earns: whether confetti bursts and which sounds play. Pure, so
 * the rule is tested; the results screen only performs what this returns.
 *
 * Every finish gets the fanfare. Confetti is for moments worth a burst: a perfect lesson, a passed Legendary
 * run, a streak that grew, the daily goal reached, or an achievement tier. A new achievement adds the sparkle sound.
 */
import type { SoundName } from "@/lib/sound";

/** The parts of a lesson result that decide a celebration (a subset of `LessonResult`). */
export type CelebrationInput = {
  kind: "LESSON" | "PRACTICE" | "LEGENDARY";
  mistakes: number;
  streakExtended: boolean;
  goalJustReached: boolean;
  achievements: readonly unknown[];
};

export type Celebration = { confetti: boolean; sounds: SoundName[] };

export function celebrationFor(r: CelebrationInput): Celebration {
  const unlocked = r.achievements.length > 0;
  const perfect = r.kind === "LESSON" && r.mistakes === 0;
  return {
    confetti: perfect || r.kind === "LEGENDARY" || r.streakExtended || r.goalJustReached || unlocked,
    sounds: unlocked ? ["complete", "unlock"] : ["complete"],
  };
}
