/**
 * Tagalog function words for "Explain my answer": the case markers, the linker and a few particles a
 * beginner sentence turns on. When a diff finds one missing, extra or swapped, its gloss says what it
 * does, so "You left out ng" comes with why ng is there.
 *
 * Glosses are deliberately short and only cover what the course teaches early; a word not listed
 * here gets no gloss rather than a guess.
 */
import { normalizeAnswer } from "@/lib/normalize";

const GLOSSES: Record<string, string> = {
  ang: "ang marks the topic (the focus) of the sentence",
  ng: 'ng marks the actor or object that is not the topic, and also means "of"',
  sa: "sa marks a place, a direction, or the person something is for or to",
  si: "si is ang for a person's name",
  ni: "ni is ng for a person's name",
  kay: "kay is sa for a person's name",
  sina: "sina is si for two or more people",
  nina: "nina is ni for two or more people",
  kina: "kina is kay for two or more people",
  mga: "mga makes the noun after it plural",
  ay: "ay comes after a topic moved to the front (Ako ay gutom = Gutom ako)",
  nang: 'nang links a verb to how it is done (Tumakbo siya nang mabilis), and also means "when"',
  pa: 'pa means "still", "yet" or "more"',
  na: 'na links a describing word to the word it describes (after a consonant), or means "already" / "now"',
  po: "po makes the sentence polite, for elders and strangers",
  opo: 'opo is the polite "yes"',
  ba: "ba turns a sentence into a yes-or-no question",
  hindi: "hindi makes the sentence negative",
};

/** What a function word does, or null for a content word (or one the course doesn't gloss). */
export function glossOf(word: string): string | null {
  return GLOSSES[normalizeAnswer(word)] ?? null;
}

/**
 * Whether `expected` is `given` with the joined linker added ("missing": maganda → magandang, bayan →
 * bayang) or `given` is `expected` with one too many ("extra"). The linker joins as -ng after a vowel
 * and as -g after n; after other consonants it is the separate word na.
 */
export function linkerChange(given: string, expected: string): "missing" | "extra" | null {
  const g = normalizeAnswer(given);
  const e = normalizeAnswer(expected);
  // A function word takes no joined linker: na → nang and pa → pang are different words, not na + -ng.
  const linked = (bare: string, withLinker: string) =>
    glossOf(bare) === null &&
    glossOf(withLinker) === null &&
    (/[aeiou]$/.test(bare) ? withLinker === `${bare}ng` : bare.endsWith("n") && withLinker === `${bare}g`);
  if (linked(g, e)) return "missing";
  if (linked(e, g)) return "extra";
  return null;
}
