/**
 * Tap-a-word glosses for stories. Stories use only course words, so every word has a meaning the course
 * already holds: the glossary (`Word` rows, as `knownWordCheck` reads them), the reviewed verb tables (the
 * analysis the verb lookup uses) and the function words every learner is assumed to have (`FUNCTION_WORDS` in
 * the vocabulary check), glossed here in a few words each. A name has no gloss and stays plain text.
 *
 * The server builds one glossary per story and sends it with the story, keyed by the normalised word (the
 * same key `lookupFor` reads), so tapping a word needs no request.
 */
import { analyse, type VerbTableData } from "@/lib/grammar/analyse";
import { tokenize } from "@/lib/grammar/tokenize";
import { FORM_LABEL } from "@/lib/grammar/types";
import { normalizeAnswer } from "@/lib/normalize";

/**
 * Short meanings of the function words (`FUNCTION_WORDS` in grammar/vocab-check.ts), for a tap, not a lesson.
 * Words the glossary also teaches (ako, siya, …) are glossed from it first.
 */
const FUNCTION_GLOSSES: Record<string, string> = {
  ang: "the (marks the topic)",
  ng: "of; marks the doer or object",
  sa: "in, at, to (place or direction)",
  si: "marks a person's name",
  ni: "of (before a name)",
  kay: "to, for (before a name)",
  mga: "makes the next word plural",
  ay: "links a fronted topic to the rest",
  ko: "my; by me",
  mo: "your; by you",
  ka: "you",
  ba: "makes a yes-or-no question",
  na: "already, now; also links a describing word",
  pa: "still, yet, more",
  po: "polite word for elders and strangers",
  opo: "yes (polite)",
  naman: "softens a reply; on the other hand",
  lang: "just, only",
  at: "and",
  may: "there is; has",
  wala: "there isn't; has none",
  hindi: "no, not",
  huwag: "don't",
  wag: "don't",
  din: "too, also",
  rin: "too, also",
  daw: "they say, reportedly",
  raw: "they say, reportedly",
  nga: "really, indeed",
  ito: "this",
  iyan: "that (near you)",
  yan: "that (near you)",
  iyon: "that (over there)",
  yon: "that (over there)",
  dito: "here",
  diyan: "there (near you)",
  doon: "there (over there)",
  ako: "I, me",
  ikaw: "you",
  siya: "he, she",
  kami: "we (not you)",
  tayo: "we (including you); let's",
  kayo: "you (plural or polite)",
  sila: "they",
  akin: "mine",
  iyo: "yours",
  kanya: "his, hers",
  amin: "ours (not yours)",
  atin: "ours (including yours)",
  inyo: "yours (plural)",
  kanila: "theirs",
  niya: "his, her; by him or her",
  namin: "our (not your)",
  natin: "our (including your)",
  ninyo: "your (plural)",
  nila: "their; by them",
  kita: "you (by me)",
  taga: "from (a place)",
  nasa: "is at, is in",
  di: "not",
};

/** What glosses are drawn from: the course glossary and the reviewed verb tables. */
export type GlossSources = { words: readonly { tl: string; en: string }[]; tables: readonly VerbTableData[] };

/** "infinitive or past": the first name of each form a word can be, joined. */
const formNames = (forms: string[]) => [...new Set(forms)].join(" or ");

/** A word on its own: a single-word glossary entry, a function word, or a verb form. */
function baseGloss(key: string, sources: GlossSources): string | null {
  const entry = sources.words.find((w) => normalizeAnswer(w.tl) === key);
  if (entry) return entry.en;
  if (Object.hasOwn(FUNCTION_GLOSSES, key)) return FUNCTION_GLOSSES[key];
  const readings = analyse(key, sources.tables);
  if (!readings.length) return null;
  const { root, en } = readings[0];
  const same = readings.filter((r) => r.root === root);
  return `${formNames(same.map((r) => FORM_LABEL[r.form].en.split(" / ")[0]))} of ${root} (${en})`;
}

/** The gloss for one word as written in a story, or null when it has none (a name). */
export function glossFor(word: string, sources: GlossSources): string | null {
  const key = normalizeAnswer(word);
  if (!key) return null;
  const own = baseGloss(key, sources);
  if (own) return own;
  // "taga-saan": the origin prefix and a word, as the vocabulary check reads it.
  const taga = /^taga-(.+)$/iu.exec(word);
  if (taga) {
    const rest = glossFor(taga[1], sources);
    return `from ${rest ?? taga[1]}`;
  }
  // The linker joins as -ng after a vowel (dalawa → dalawang) and as -g after n.
  if (key.endsWith("ng")) {
    const base = /[aeiou]ng$/u.test(key) ? baseGloss(key.slice(0, -2), sources) : null;
    const afterN = baseGloss(key.slice(0, -1), sources);
    if (base ?? afterN) return `${base ?? afterN} (with the linker -${base ? "ng" : "g"})`;
  }
  const phrase = sources.words.find((w) => normalizeAnswer(w.tl).split(" ").includes(key));
  return phrase ? `part of “${phrase.tl}” (${phrase.en})` : null;
}

/** Every distinct word of `texts`, by its normalised form, mapped to its gloss; words with none are left out. */
export function storyGlossary(texts: readonly string[], sources: GlossSources): Record<string, string> {
  const glossary: Record<string, string> = {};
  for (const token of texts.flatMap(tokenize)) {
    if (!token.word) continue;
    const key = normalizeAnswer(token.text);
    if (Object.hasOwn(glossary, key)) continue;
    const gloss = glossFor(token.text, sources);
    if (gloss) glossary[key] = gloss;
  }
  return glossary;
}
