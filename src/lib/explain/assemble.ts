/**
 * The deterministic explainer: turns `ExplainFacts` into the explanation the learner reads, using only
 * what the course already has (grading's own notes, the word diff, verb tables, function-word glosses
 * and the pattern cards). It needs no API key and is the fallback whenever Claude is off or fails.
 *
 * For a wrong answer the points are ordered from most to least specific: verb-form contrasts, wrong
 * table cells, swapped or misspelt words, missing words, extra words, then word order. The summary is
 * grading's note when there is one (it already names known mistakes), otherwise the first point.
 */
import { FORM_LABEL } from "@/lib/grammar/types";
import { normalizeAnswer } from "@/lib/normalize";
import { glossOf, linkerChange } from "./function-words";
import { words, type Swap } from "./diff";
import type { Explanation, ExplainFacts } from "./types";
import { describeContrast, describeReading } from "./verbs";

/** At most this many points under the summary: the sheet is small and a phone screen smaller. */
export const MAX_DETAILS = 4;

/** Exercises answered by picking an option, where "you picked X" reads better than a word diff. */
const CHOICE_TYPES = new Set(["select_translation", "fill_blank", "listen_select", "dialogue", "find_root"]);

const sentence = (s: string) => (/[.!?]$/.test(s) ? s : `${s}.`);

/** "a", "a and b", "a, b and c". */
function listOf(items: readonly string[]): string {
  return items.length <= 1 ? (items[0] ?? "") : `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;
}

/** A Tagalog word with its course meaning in brackets, when the glossary has one: "gutom (hungry)". */
function withMeaning(facts: ExplainFacts, word: string): string {
  const entry = facts.answerLang === "tl" ? facts.meanings.find((m) => m.tl === normalizeAnswer(word)) : undefined;
  return entry ? `${word} (${entry.en})` : word;
}

/** The gloss of a Tagalog function word, or null (always null for English answers). */
function gloss(facts: ExplainFacts, word: string): string | null {
  return facts.answerLang === "tl" ? glossOf(word) : null;
}

function swapPoints(facts: ExplainFacts, s: Swap): string[] {
  const linker = facts.answerLang === "tl" ? linkerChange(s.given, s.expected) : null;
  if (linker === "missing") return [`Add the linker: ${s.given} becomes ${s.expected} to join the next word.`];
  if (linker === "extra") return [`No linker here: write ${s.expected}, not ${s.given}.`];
  if (s.kind === "typo") return [`${s.given} is misspelt: it's ${s.expected}.`];
  if (s.kind === "related") return []; // named by its verb contrast
  const glosses = [gloss(facts, s.given), gloss(facts, s.expected)].flatMap((g) => (g ? [sentence(g)] : []));
  return [
    `You wrote ${withMeaning(facts, s.given)} where the answer has ${withMeaning(facts, s.expected)}.`,
    ...glosses,
  ];
}

/** Every point about a wrong answer, most specific first. */
function wrongPoints(facts: ExplainFacts): string[] {
  const points = facts.verbs.map(describeContrast);
  for (const cell of facts.cells) {
    const named = facts.verbs.some((v) => normalizeAnswer(v.expected.canonical) === normalizeAnswer(cell.expected));
    if (!named)
      points.push(
        `In the ${FORM_LABEL[cell.form].en} cell you put ${cell.given || "nothing"}; it takes ${cell.expected}.`,
      );
  }
  if (facts.given !== null && CHOICE_TYPES.has(facts.type)) {
    const target = facts.type === "fill_blank" ? "the blank needs" : "the answer is";
    points.push(`You picked ${facts.given}; ${target} ${facts.expected}.`);
    for (const word of [facts.given, facts.expected]) {
      const g = gloss(facts, word);
      if (g) points.push(sentence(g));
    }
    // A picked option the course has a word for: "take care is ingat in Tagalog" / "ingat means take care".
    const picked = normalizeAnswer(facts.given);
    const entry =
      facts.answerLang === "tl"
        ? facts.meanings.find((m) => m.tl === picked)
        : facts.meanings.find((m) => normalizeAnswer(m.en) === picked);
    if (entry && !gloss(facts, facts.given))
      points.push(
        facts.answerLang === "tl" ? `${facts.given} means ${entry.en}.` : `${facts.given} is ${entry.tl} in Tagalog.`,
      );
  }
  const diff = facts.diff;
  if (diff) {
    const onlyOrder = diff.moved.length > 0 && !diff.missing.length && !diff.extra.length && !diff.swapped.length;
    // Tagalog lets phrases after the verb move, so an order-only miss may be a missing alternate.
    if (onlyOrder)
      return [
        ...points,
        "You have the right words, but this exercise expects another order.",
        `The course's answer puts them in this order: ${sentence(facts.expected)} Tagalog can move some phrases, so if yours sounds right too, the exercise may just not list it yet.`,
      ];
    for (const s of diff.swapped) points.push(...swapPoints(facts, s));
    // Function words get a line each (with what they do); content words share one line.
    const missing = diff.missing.filter((w) => !gloss(facts, w));
    for (const word of diff.missing) {
      const g = gloss(facts, word);
      if (g) points.push(`You left out ${word}: ${sentence(g)}`);
    }
    if (missing.length) points.push(`You left out ${listOf(missing.map((w) => withMeaning(facts, w)))}.`);
    const extra = diff.extra.filter((w) => !gloss(facts, w));
    for (const word of diff.extra) {
      const g = gloss(facts, word);
      if (g) points.push(`${word} doesn't belong here; ${sentence(g)}`);
    }
    if (extra.length)
      points.push(
        `${listOf(extra.map((w) => withMeaning(facts, w)))} ${extra.length === 1 ? "isn't" : "aren't"} in the answer.`,
      );
    if (diff.moved.length) points.push(`Check the word order: the answer reads ${sentence(facts.expected)}`);
  }
  return points;
}

function rightPoints(facts: ExplainFacts): { summary: string; details: string[] } {
  if (facts.type === "speak" && facts.given === null)
    return {
      summary: `You skipped this one, so there is nothing to correct. It says: ${sentence(facts.correctAnswer)}`,
      details: [],
    };
  const details = facts.answerVerbs.map(describeReading);
  // Word by word, when the course knows at least two of the answer's words.
  if (facts.answerLang === "tl") {
    const answerWords = words(facts.expected);
    const known = answerWords.filter((w) => facts.meanings.some((m) => m.tl === w));
    if (answerWords.length > 1 && known.length >= 2)
      details.push(`Word by word: ${answerWords.map((w) => withMeaning(facts, w)).join(", ")}.`);
  }
  if (facts.verdict === "typo") {
    const slip = facts.diff?.swapped.find((s) => s.kind !== "related");
    const summary = !slip
      ? `Accepted with a small slip. The spelling is ${sentence(facts.correctAnswer)}`
      : // Only without a known-word check: with one, grading rejects a swap before it can be a typo.
        slip.kind === "word"
        ? `Accepted, but ${withMeaning(facts, slip.given)} and ${withMeaning(facts, slip.expected)} are different words: the answer uses ${slip.expected}.`
        : `Accepted, but check the spelling: ${slip.given} should be ${slip.expected}.`;
    return { summary, details };
  }
  return { summary: `That's right: ${sentence(facts.correctAnswer)}`, details };
}

/** One example from the patterns' cards that isn't the answer or the task itself. */
function pickExample(facts: ExplainFacts): Explanation["example"] {
  const seen = new Set([facts.expected, facts.correctAnswer, facts.task].map(normalizeAnswer));
  for (const p of facts.patterns) {
    const fresh = p.examples.find(
      ([tl]) => !seen.has(normalizeAnswer(tl)) && !normalizeAnswer(facts.task).includes(normalizeAnswer(tl)),
    );
    if (fresh) return { tl: fresh[0], en: fresh[1] };
  }
  return null;
}

/** The rule-based explanation for `facts`. */
export function assembleExplanation(facts: ExplainFacts): Explanation {
  let summary: string;
  let details: string[];
  if (facts.verdict === "wrong") {
    const points = wrongPoints(facts);
    summary = facts.known ?? points[0] ?? `The answer is ${sentence(facts.correctAnswer)}`;
    details = points;
  } else {
    ({ summary, details } = rightPoints(facts));
  }
  const unique = [...new Set(details)].filter((d) => d !== summary).slice(0, MAX_DETAILS);
  return {
    verdict: facts.verdict,
    summary,
    details: unique,
    patterns: facts.patterns.map(({ slug, title, rule }) => ({ slug, title, rule })),
    example: pickExample(facts),
    source: "rules",
  };
}
