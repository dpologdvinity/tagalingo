/**
 * The answers a Legendary run got wrong, for the review list its end screens show (where each one can be
 * explained, since the run is over). `promptOf` names what an exercise asked in one short line, in the
 * language it was asked in, so the list reads "what you were asked → the answer" without replaying it.
 */
import type { ClientExercise } from "@/lib/content/client-view";
import type { ExplainTarget } from "./explain-answer";

/** One wrong Check: the exercise, the accepted answer the sheet showed, and the graded Check to explain. */
export type Missed = { exercise: ClientExercise; correctAnswer: string; target: ExplainTarget };

/** What `exercise` asked, in one line, and the language of that line. */
export function promptOf(exercise: ClientExercise): { text: string; lang: "tl" | "en" } {
  switch (exercise.type) {
    case "select_translation":
    case "type_translation":
    case "word_bank":
      return { text: exercise.prompt, lang: exercise.promptLang };
    case "fill_blank":
    case "conjugate":
      return { text: exercise.translation, lang: "en" };
    case "listen_select":
      return { text: exercise.audio, lang: "tl" };
    case "speak":
      return { text: exercise.text, lang: "tl" };
    case "dialogue":
      return { text: exercise.lines.at(-1)?.tl ?? "", lang: "tl" };
    case "find_root":
      return { text: exercise.word, lang: "tl" };
    case "transform":
      return { text: exercise.source, lang: "tl" };
    case "paradigm":
      return { text: `${exercise.root} (${exercise.en})`, lang: "tl" };
    case "match_pairs":
      return { text: "Match the pairs", lang: "en" };
    default:
      return exercise satisfies never;
  }
}

/** The language of `exercise`'s accepted answer: English for a translation out of Tagalog or a picked meaning. */
export function answerLangOf(exercise: ClientExercise): "tl" | "en" {
  switch (exercise.type) {
    case "select_translation":
    case "type_translation":
    case "word_bank":
      return exercise.promptLang === "tl" ? "en" : "tl";
    case "listen_select":
      return "en";
    default:
      return "tl";
  }
}
