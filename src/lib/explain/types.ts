/**
 * Shapes shared by the "Explain my answer" pieces: the facts the server gathers about one graded
 * answer (`ExplainFacts`, server-only: they hold the accepted answers) and the explanation the
 * learner sees (`Explanation`, sent to the browser only after the answer was graded).
 */
import type { ExerciseType } from "@/lib/content/schema";
import type { VerbForm } from "@/lib/grammar/types";
import type { TokenDiff } from "./diff";
import type { VerbContrast, VerbReading } from "./verbs";

export type Verdict = "correct" | "typo" | "wrong";

/** One course word: its Tagalog and its English meaning. */
export type GlossaryEntry = { tl: string; en: string };

/** A grammar pattern the exercise drills, with the parts of its card an explanation can quote. */
export type PatternFact = { slug: string; title: string; rule: string; examples: [string, string][] };

/** Everything known about one graded answer; both explainers work from these facts only. */
export type ExplainFacts = {
  verdict: Verdict;
  type: ExerciseType;
  /** What the learner was asked, in words (the prompt, sentence or instruction). */
  task: string;
  /** The language the answer is written in; markers and verbs are only named for Tagalog. */
  answerLang: "tl" | "en";
  /** The learner's answer as text (typed or built words, the picked option, a transcript); null if none. */
  given: string | null;
  /** The accepted answer closest to the learner's, or the right option. */
  expected: string;
  /** The correct answer as the feedback sheet showed it. */
  correctAnswer: string;
  /** What grading already said about this answer (a known mistake, an option's why, a verb-form note). */
  known: string | null;
  /** Word diff of `given` against `expected`, for answers made of words. */
  diff: TokenDiff | null;
  /** Learner words that are other forms of the answer's verb, and how they differ. */
  verbs: VerbContrast[];
  /** Verb forms in the expected answer, named when the answer is right. */
  answerVerbs: VerbReading[];
  /** Paradigm only: the hidden cells filled wrongly. */
  cells: { form: VerbForm; given: string; expected: string }[];
  patterns: PatternFact[];
  /** Course words (tl, en) for the Tagalog words in play, or for a picked English option. */
  meanings: GlossaryEntry[];
};

/** A grammar pattern as an explanation links to it (its card is at /grammar#slug). */
export type ExplainedPattern = { slug: string; title: string; rule: string };

/** The explanation the learner sees. */
export type Explanation = {
  verdict: Verdict;
  /** One or two sentences: what differs (or why it is right). */
  summary: string;
  /** Specific differences, one sentence each; may be empty. */
  details: string[];
  patterns: ExplainedPattern[];
  /** One more example of the pattern, Tagalog with its English. */
  example: { tl: string; en: string } | null;
  /** Who wrote `summary` and `details`: the course's own rules, or Claude grounded in them. */
  source: "rules" | "claude";
};
