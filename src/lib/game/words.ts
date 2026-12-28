/**
 * Word strength: how well a learner knows one vocabulary word, for the Words page and the
 * "Practise weak words" session.
 *
 * Words have no answers of their own: an answer counts toward a word when the exercise it was
 * given for mentions that word (`exerciseMentions`). The answers are folded in time order into a
 * strength in [0, 1] with the same kind of moving average and decay as grammar
 * patterns (`@/lib/game/strength`, different constants), then labelled new / weak / good / strong. Everything here is pure; callers
 * pass `now` explicitly.
 */
import { normalizeAnswer } from "@/lib/normalize";

export type WordLabel = "new" | "weak" | "good" | "strong";

/**
 * Tuning: a word starts at `initial` (between weak and good, so one answer moves it a label either
 * way), decays with a `halfLifeDays` half-life since its last answer, is weak below `weakBelow` and
 * strong from `strongAt` once `strongMinAnswers` answers back it up.
 */
export const WORD_STRENGTH = {
  initial: 0.4,
  alpha: 0.35,
  halfLifeDays: 30,
  weakBelow: 0.5,
  strongAt: 0.8,
  strongMinAnswers: 3,
} as const;

export type WordAnswer = { correct: boolean; answeredAt: Date };
export type WordStanding = { label: WordLabel; strength: number; attempts: number };

const MS_PER_DAY = 86_400_000;

/** Strength after decaying from `last` to `at`, with the word half-life. */
function decay(s: number, last: Date, at: Date): number {
  const days = Math.max(0, (at.getTime() - last.getTime()) / MS_PER_DAY);
  return s * Math.pow(0.5, days / WORD_STRENGTH.halfLifeDays);
}

/**
 * The standing of a word at `now` given every answer that touched it. Answers after `now` are
 * ignored. With none, the word is "new" (met in a lesson but never tested on its own).
 */
export function wordStanding(answers: readonly WordAnswer[], now: Date): WordStanding {
  const seen = answers.filter((a) => a.answeredAt.getTime() <= now.getTime());
  seen.sort((a, b) => a.answeredAt.getTime() - b.answeredAt.getTime());
  if (seen.length === 0) return { label: "new", strength: WORD_STRENGTH.initial, attempts: 0 };
  let s = WORD_STRENGTH.initial;
  let last: Date | null = null;
  for (const a of seen) {
    const decayed = last ? decay(s, last, a.answeredAt) : s;
    s = decayed + WORD_STRENGTH.alpha * ((a.correct ? 1 : 0) - decayed);
    last = a.answeredAt;
  }
  const strength = last ? decay(s, last, now) : s;
  const label: WordLabel =
    strength < WORD_STRENGTH.weakBelow
      ? "weak"
      : strength >= WORD_STRENGTH.strongAt && seen.length >= WORD_STRENGTH.strongMinAnswers
        ? "strong"
        : "good";
  return { label, strength, attempts: seen.length };
}

/** Every string anywhere in an exercise payload (prompts, options, sentences, pairs...). */
export function payloadStrings(payload: unknown): string[] {
  if (typeof payload === "string") return [payload];
  if (Array.isArray(payload)) return payload.flatMap(payloadStrings);
  if (payload !== null && typeof payload === "object") return Object.values(payload).flatMap(payloadStrings);
  return [];
}

/**
 * Whether any of `strings` contains `tagalog` as a whole word or phrase (case, accents, hyphens
 * and punctuation ignored, so "Salamat, Ana!" mentions "salamat" but "sala" is not in it).
 */
export function exerciseMentions(tagalog: string, strings: readonly string[]): boolean {
  const word = normalizeAnswer(tagalog);
  if (word === "") return false;
  const needle = ` ${word} `;
  return strings.some((s) => ` ${normalizeAnswer(s)} `.includes(needle));
}

export type WordRow = { tagalog: string; label: WordLabel; strength: number; learnedAt: Date };
export type WordSort = "weakest" | "az" | "recent";

/** Weakest-first order: weak, then new, then good, then strong; weaker strength first within a label. */
const LABEL_RANK: Record<WordLabel, number> = { weak: 0, new: 1, good: 2, strong: 3 };

/** A sorted copy of `rows`; ties always fall back to A to Z so the order is stable. */
export function sortWords<T extends WordRow>(rows: readonly T[], sort: WordSort): T[] {
  const az = (a: T, b: T) => a.tagalog.localeCompare(b.tagalog, "tl");
  const by: Record<WordSort, (a: T, b: T) => number> = {
    weakest: (a, b) => LABEL_RANK[a.label] - LABEL_RANK[b.label] || a.strength - b.strength || az(a, b),
    az,
    recent: (a, b) => b.learnedAt.getTime() - a.learnedAt.getTime() || az(a, b),
  };
  return [...rows].sort(by[sort]);
}
