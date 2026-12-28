/**
 * "Is this a real word of the course?": a glossary word (or a word inside a glossary phrase), a
 * function word, or a form in a reviewed verb table. Grading uses it so a one-letter slip that lands
 * on a different real word (siya for sila) is a wrong word, not a typo; the explainer uses it so the
 * same swap is reported as a word swap.
 */
import type { VerbTableData } from "@/lib/grammar/analyse";
import { normalizeAnswer } from "@/lib/normalize";
import { glossOf } from "./function-words";
import { readingsOf } from "./verbs";

/** A predicate over single Tagalog words (any case or accent; it normalises). */
export type IsWord = (word: string) => boolean;

/** The predicate for a course: its glossary (`tl` entries), the function words and the verb tables. */
export function knownWordCheck(glossary: readonly { tl: string }[], tables: readonly VerbTableData[]): IsWord {
  const known = new Set<string>();
  for (const { tl } of glossary) {
    const whole = normalizeAnswer(tl);
    known.add(whole);
    for (const part of whole.split(" ")) if (part) known.add(part);
  }
  return (word) => {
    const w = normalizeAnswer(word);
    return known.has(w) || glossOf(w) !== null || readingsOf(w, tables).length > 0;
  };
}
