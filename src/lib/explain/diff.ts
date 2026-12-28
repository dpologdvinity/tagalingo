/**
 * Word-level diff of a learner's answer against an accepted one, for "Explain my answer".
 *
 * Both sides are normalised (`normalizeAnswer`) and split into words. A longest common subsequence
 * anchors the words that are right and in the right order; what is left is classified:
 *  - `moved`: a word on both sides that the anchors couldn't keep (right word, wrong place);
 *  - `swapped`: inside one gap between anchors, a learner word paired with an answer word, either
 *    because the caller says they are `related` (another form of the same verb), because the learner's
 *    word is within `typoBudget` edits of it (unless the learner's word is a real word, per `isWord`; the grader makes the same call), or because the gap holds exactly one word on each side;
 *  - `missing` / `extra`: answer words the learner left out, and learner words the answer doesn't have.
 * Pure and deterministic: ties in the alignment keep the learner's earliest words as anchors.
 */
import { levenshtein } from "@/lib/game/grading";
import { normalizeAnswer } from "@/lib/normalize";

export type Swap = { given: string; expected: string; kind: "related" | "typo" | "word" };

export type TokenDiff = {
  /** Answer words the learner left out, in answer order. */
  missing: string[];
  /** Learner words the answer does not have, in the learner's order. */
  extra: string[];
  /** Words in both, but out of order. */
  moved: string[];
  /** A learner word standing where the answer has a different one. */
  swapped: Swap[];
};

export type DiffOptions = {
  /** True when the learner's word `given` is another form of the answer's word `expected`. */
  related?: (given: string, expected: string) => boolean;
  /**
   * True for a real word (a course word, a function word, a verb form). A slip between two real words
   * (siya for sila, bahay for buhay) is a different word, not a misspelling.
   */
  isWord?: (word: string) => boolean;
};

/** Normalised words of `text`. */
export const words = (text: string): string[] => normalizeAnswer(text).split(" ").filter(Boolean);

/** Edits a word may be off by and still count as a misspelling: none under four letters ("sa" vs "si"). */
export function typoBudget(word: string): number {
  return word.length >= 7 ? 2 : word.length >= 4 ? 1 : 0;
}

/**
 * Edit distance that also counts swapping two neighbouring letters as one edit ("isad" for "isda"), the
 * optimal-string-alignment variant of Damerau-Levenshtein. Used only to recognise misspellings.
 */
export function slipDistance(a: string, b: string): number {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...new Array<number>(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++)
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1])
        d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
    }
  return d[a.length][b.length];
}

/**
 * The accepted answer nearest `given` by edit distance (normalised); the first one wins ties, and an
 * empty answer gets the first (the course's main answer).
 */
export function closestAnswer(given: string, accepted: readonly string[]): string {
  if (accepted.length === 0) throw new Error("closestAnswer needs at least one accepted answer");
  const target = normalizeAnswer(given);
  if (target === "") return accepted[0];
  let best = accepted[0];
  let bestDistance = Infinity;
  for (const answer of accepted) {
    const distance = levenshtein(target, normalizeAnswer(answer));
    if (distance < bestDistance) [best, bestDistance] = [answer, distance];
  }
  return best;
}

/** Index pairs of a longest common subsequence of `a` and `b`, preferring early anchors in `a` on ties. */
function anchors(a: readonly string[], b: readonly string[]): [number, number][] {
  // suffix[i][j] = LCS length of a[i..] and b[j..].
  const suffix = Array.from({ length: a.length + 1 }, () => new Array<number>(b.length + 1).fill(0));
  for (let i = a.length - 1; i >= 0; i--)
    for (let j = b.length - 1; j >= 0; j--)
      suffix[i][j] = a[i] === b[j] ? suffix[i + 1][j + 1] + 1 : Math.max(suffix[i + 1][j], suffix[i][j + 1]);
  const pairs: [number, number][] = [];
  for (let i = 0, j = 0; i < a.length && j < b.length;) {
    if (a[i] === b[j]) pairs.push([i++, j++]);
    else if (suffix[i + 1][j] >= suffix[i][j + 1]) i++;
    else j++;
  }
  return pairs;
}

/** Pair words of one gap by `match`, closest edit distance first; paired words leave the lists. */
function pairUp(given: string[], expected: string[], kind: Swap["kind"], match: (g: string, e: string) => boolean) {
  const swaps: Swap[] = [];
  for (let e = 0; e < expected.length;) {
    let pick = -1;
    for (let g = 0; g < given.length; g++) {
      if (!match(given[g], expected[e])) continue;
      if (pick < 0 || slipDistance(given[g], expected[e]) < slipDistance(given[pick], expected[e])) pick = g;
    }
    if (pick < 0) {
      e++;
      continue;
    }
    swaps.push({ given: given[pick], expected: expected[e], kind });
    given.splice(pick, 1);
    expected.splice(e, 1);
  }
  return swaps;
}

/** Diff the learner's `givenText` against the accepted `expectedText` (see the module comment). */
export function diffTokens(
  givenText: string,
  expectedText: string,
  { related, isWord = () => false }: DiffOptions = {},
): TokenDiff {
  const given = words(givenText);
  const expected = words(expectedText);
  const pairs = anchors(given, expected);

  // The unmatched words between consecutive anchors (and before the first / after the last).
  const gaps: { given: string[]; expected: string[] }[] = [];
  let [gi, ei] = [0, 0];
  for (const [g, e] of [...pairs, [given.length, expected.length] as [number, number]]) {
    gaps.push({ given: given.slice(gi, g), expected: expected.slice(ei, e) });
    [gi, ei] = [g + 1, e + 1];
  }

  // A word on both sides but outside the anchors was moved; take each such pair out of its gap.
  const moved: string[] = [];
  for (const gap of gaps) {
    for (let k = 0; k < gap.given.length;) {
      const word = gap.given[k];
      const home = gaps.find((other) => other.expected.includes(word));
      if (!home) {
        k++;
        continue;
      }
      moved.push(word);
      gap.given.splice(k, 1);
      home.expected.splice(home.expected.indexOf(word), 1);
    }
  }

  const swapped: Swap[] = [];
  const missing: string[] = [];
  const extra: string[] = [];
  for (const gap of gaps) {
    if (related) swapped.push(...pairUp(gap.given, gap.expected, "related", related));
    const typo = (g: string, e: string) => slipDistance(g, e) <= typoBudget(e) && !isWord(g);
    swapped.push(...pairUp(gap.given, gap.expected, "typo", typo));
    if (gap.given.length === 1 && gap.expected.length === 1) {
      swapped.push({ given: gap.given[0], expected: gap.expected[0], kind: "word" });
      continue;
    }
    missing.push(...gap.expected);
    extra.push(...gap.given);
  }
  return { missing, extra, moved, swapped };
}
