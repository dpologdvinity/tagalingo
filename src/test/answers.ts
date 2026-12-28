/**
 * Test-only helpers (integration tests; never imported by app code): an answer that grades right, and
 * one that grades wrong, for any exercise type.
 */
import { normalizeAnswer } from "@/lib/game/grading";
import type { ParsedExercise } from "@/lib/content/schema";

/**
 * A correct answer for any exercise, derived from its payload. Every exercise type needs a case:
 * the shipped lessons mix vocabulary and grammar drills, and a lesson is only played through if
 * each of its exercises can be answered.
 */
export function correctAnswer(ex: ParsedExercise): unknown {
  switch (ex.type) {
    case "select_translation":
    case "fill_blank":
    case "listen_select":
    case "dialogue":
      return { choice: ex.payload.answerIndex };
    case "speak":
      return { transcript: ex.payload.text };
    case "word_bank":
      return { tokens: ex.payload.answer };
    case "match_pairs":
      return { completed: true };
    case "type_translation":
    case "conjugate":
      return { text: ex.payload.answers[0] };
    case "find_root":
      return ex.payload.mode === "choice"
        ? { choice: ex.payload.options!.findIndex((o) => normalizeAnswer(o) === normalizeAnswer(ex.payload.root)) }
        : { text: ex.payload.root };
    case "transform":
      return ex.payload.mode === "build"
        ? { tokens: ex.payload.answers[0] }
        : { text: ex.payload.answers[0].join(" ") };
    case "paradigm":
      return { cells: Object.fromEntries(ex.payload.cells.filter((c) => c.hidden).map((c) => [c.form, c.value])) };
    default:
      return ex satisfies never;
  }
}

/** An answer that grades wrong for any exercise type (and is not a skip). */
export function wrongAnswer(ex: ParsedExercise): unknown {
  switch (ex.type) {
    case "select_translation":
    case "fill_blank":
    case "listen_select":
    case "dialogue":
    case "find_root":
      return { choice: -1, text: "zzz" }; // out of range for the choice types, never the root for typed ones
    case "speak":
      return { transcript: "zzz" };
    case "word_bank":
      return { tokens: ["zzz"] };
    case "match_pairs":
      return {};
    case "type_translation":
    case "conjugate":
      return { text: "zzz" };
    case "transform":
      return ex.payload.mode === "build" ? { tokens: ["zzz"] } : { text: "zzz" };
    case "paradigm":
      return { cells: {} };
    default:
      return ex satisfies never;
  }
}
