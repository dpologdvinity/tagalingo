/**
 * Sound effects as data: each sound is a few synthesised tones, played by the `useSound` hook with the
 * Web Audio API. There are no audio files to ship or cache. Kept pure so the set can be unit tested.
 */

export type SoundName = "correct" | "wrong" | "complete" | "unlock" | "claim";

/** One note: a waveform at `freq` Hz from `at` seconds for `dur` seconds, at `gain` (0-1, kept quiet). */
export type Tone = { freq: number; at: number; dur: number; type: OscillatorType; gain: number };

/** Note frequencies in Hz (equal temperament, A4 = 440). */
const C5 = 523.25;
const E5 = 659.25;
const G5 = 783.99;
const B5 = 987.77;
const C6 = 1046.5;
const E6 = 1318.51;
const G6 = 1567.98;
const C7 = 2093;

export const SOUNDS: Record<SoundName, readonly Tone[]> = {
  // A bright two-note rise.
  correct: [
    { freq: C5, at: 0, dur: 0.1, type: "triangle", gain: 0.16 },
    { freq: G5, at: 0.09, dur: 0.18, type: "triangle", gain: 0.16 },
  ],
  // A short, low, soft buzz: a nudge rather than a punishment.
  wrong: [
    { freq: 165, at: 0, dur: 0.16, type: "sawtooth", gain: 0.1 },
    { freq: 130, at: 0.14, dur: 0.22, type: "sawtooth", gain: 0.1 },
  ],
  // A rising major arpeggio that lands and holds.
  complete: [
    { freq: C5, at: 0, dur: 0.14, type: "triangle", gain: 0.17 },
    { freq: E5, at: 0.13, dur: 0.14, type: "triangle", gain: 0.17 },
    { freq: G5, at: 0.26, dur: 0.14, type: "triangle", gain: 0.17 },
    { freq: C6, at: 0.4, dur: 0.6, type: "triangle", gain: 0.2 },
  ],
  // A quick glitter of high notes.
  unlock: [
    { freq: E6, at: 0, dur: 0.12, type: "sine", gain: 0.13 },
    { freq: G6, at: 0.08, dur: 0.12, type: "sine", gain: 0.13 },
    { freq: B5 * 2, at: 0.16, dur: 0.12, type: "sine", gain: 0.13 },
    { freq: C7, at: 0.24, dur: 0.4, type: "sine", gain: 0.14 },
  ],
  // Two coin-like pings.
  claim: [
    { freq: B5, at: 0, dur: 0.08, type: "square", gain: 0.07 },
    { freq: E6, at: 0.08, dur: 0.3, type: "square", gain: 0.07 },
  ],
};

/** Seconds until the last tone of `name` ends. */
export function soundLength(name: SoundName): number {
  return Math.max(...SOUNDS[name].map((t) => t.at + t.dur));
}
