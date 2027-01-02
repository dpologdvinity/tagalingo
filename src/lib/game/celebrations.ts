/**
 * Which celebration a finished lesson earns: whether confetti bursts and which sounds play. Pure, so
 * the rule is tested; the results screen only performs what this returns.
 *
 * Every finish gets the fanfare. Confetti is for moments worth a burst: a perfect lesson or story, a streak that
 * grew, the daily goal reached, or an achievement tier. A new achievement adds the sparkle sound.
 */
import type { SoundName } from "@/lib/sound";

/** The parts of a lesson result that decide a celebration (a subset of `LessonResult`). */
export type CelebrationInput = {
  kind: "LESSON" | "PRACTICE" | "STORY";
  mistakes: number;
  streakExtended: boolean;
  goalJustReached: boolean;
  achievements: readonly unknown[];
};

export type Celebration = { confetti: boolean; sounds: SoundName[] };

export function celebrationFor(r: CelebrationInput): Celebration {
  const unlocked = r.achievements.length > 0;
  // Practice reviews what was learned, so only a lesson or a story can be "perfect".
  const perfect = r.kind !== "PRACTICE" && r.mistakes === 0;
  return {
    confetti: perfect || r.streakExtended || r.goalJustReached || unlocked,
    sounds: unlocked ? ["complete", "unlock"] : ["complete"],
  };
}
