/**
 * Known-vocabulary check for grammar content and stories: every Tagalog word in a pattern's examples, table
 * cells and drills must already be taught by the time the pattern's lesson is reached, and every Tagalog word
 * of a story by the end of its unit.
 *
 * "Known" means a lesson word (see `knownWordsUpTo`), a function word, a name (capitalised
 * mid-sentence) or an inflected form of an approved verb table. English text (explanations,
 * translations, instructions) and a pattern's "common mistakes" are not checked.
 */
import { knownWordsUpTo, type CourseDefinition } from "../content/course";
import type { StoryFile, StoryPayload } from "../content/story-schema";
import { analyse, type VerbTableData } from "./analyse";

/**
 * Words every learner is assumed to have without a lesson: particles, pronouns and demonstratives.
 * Extend only by commit, with a comment saying why. `taga` is the origin prefix of "taga-Maynila";
 * `nasa` ("is at", sa fused with na) is the locative particle the course's own word examples use
 * from Pamilya on (Nasa bahay si Nanay), and the nasa-nasaan-saan card teaches it.
 */
export const FUNCTION_WORDS: ReadonlySet<string> = new Set(
  (
    "ang ng sa si ni kay mga ay ko mo ka ba na pa po opo naman lang at may wala hindi huwag din rin daw raw nga " +
    "ito iyan iyon dito diyan doon ako ikaw siya kami tayo kayo sila akin iyo kanya amin atin inyo kanila " +
    "niya namin natin ninyo nila kita taga nasa " +
    // Contraction fragments left after splitting at the apostrophe: ba't, sa'yo, 'yan, 'yon, 'di, 'wag.
    "t yo yan yon di wag"
  ).split(" "),
);

/** The superlative prefix: pinaka- + a description is "the most …" (pinakamatangkad, the tallest). */
const SUPERLATIVE = "pinaka";

/** Trims anything that is not a letter or digit from both ends (this also removes the "___" blank). */
const trimEdges = (s: string) => s.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, "");

const isCapitalised = (s: string) => /^\p{Lu}/u.test(s);

/** Closing quotes that may follow a sentence-final mark: `."` `.”` `.’` `.'`. */
const CLOSING_QUOTES = `"\u201D\u2019'`;
/** Quotes that open quoted speech. A bare apostrophe is not listed: it also starts contractions ('yan). */
const OPENING_QUOTE = /^["\u201C\u2018]/u;
/**
 * Abbreviations that do not end a sentence: titles and suffixes. An explicit list, not a shape rule,
 * because short ordinary words ("Opo.", "Oo.", "Ako.") must still end one. Single capital letters
 * ("A.", "G.") are initials and are matched separately.
 */
const ABBREVIATIONS: ReadonlySet<string> = new Set([
  "Gg.",
  "Gng.",
  "Bb.",
  "Dr.",
  "Dra.",
  "Sr.",
  "Jr.",
  "St.",
  "Sta.",
  "Sto.",
  "Mr.",
  "Mrs.",
  "Ms.",
  "Atty.",
  "Engr.",
]);
const INITIAL = /^\p{Lu}\.$/u;
const SENTENCE_END = new RegExp(`[.!?\u2026][${CLOSING_QUOTES}]*$`, "u");

const isAbbreviation = (token: string) => ABBREVIATIONS.has(token) || INITIAL.test(token);

/** True when the raw whitespace-delimited token closes a sentence (and is not an abbreviation). */
function endsSentence(raw: string): boolean {
  const bare = raw.replace(new RegExp(`[${CLOSING_QUOTES}]+$`, "u"), "");
  return SENTENCE_END.test(raw) && !isAbbreviation(bare.replace(/^["\u201C\u2018(]+/u, ""));
}

/**
 * Words of `sentence` that are neither known, function words, names nor forms of an approved verb
 * table, lower-cased, in order of first appearance. Tokens are whitespace-separated and trimmed of
 * edge punctuation. A capitalised token is a name unless it is sentence-initial: the first token,
 * one after a sentence end (not after an abbreviation like "Gng."), after an opening quote or after
 * a colon. A word may carry the -ng / -g linker (isdang, ulang) and contractions split on
 * apostrophes (ba't, sa'yo). The superlative pinaka- on a course word is known (pinakamatangkad).
 * `taga-X` is checked as `taga` plus `X`; other hyphenated tokens (mag-aral, nag-aaral) are checked
 * whole.
 */
export function unknownWords(sentence: string, known: ReadonlySet<string>, tables: readonly VerbTableData[]): string[] {
  const isBase = (word: string) => known.has(word) || FUNCTION_WORDS.has(word) || analyse(word, tables).length > 0;
  // The linker -ng follows a vowel and -g follows n (ulan -> ulang); the base word must be known.
  /** True when `word`, or `word` without a trailing linker, passes `base`. */
  const withLinker = (word: string, base: (w: string) => boolean) => {
    if (base(word)) return true;
    if (!word.endsWith("ng")) return false;
    // After a vowel the linker is -ng (isda -> isdang); after n it is -g (ulan -> ulang).
    const afterVowel = word.slice(0, -2);
    return (/[aeiou]$/u.test(afterVowel) && base(afterVowel)) || base(word.slice(0, -1));
  };
  // pinaka- joins a description, so like taga- it is the prefix plus a course word (which may carry
  // the linker: pinakamagandang). Function words and verb forms don't count, so a typo like
  // "pinakang" is still reported.
  const isKnown = (word: string) => {
    if (withLinker(word, isBase)) return true;
    const rest = word.startsWith(SUPERLATIVE) ? word.slice(SUPERLATIVE.length).replace(/^-/u, "") : "";
    return rest !== "" && withLinker(rest, (w) => known.has(w));
  };
  const unknown: string[] = [];
  const report = (word: string) => {
    if (!unknown.includes(word)) unknown.push(word);
  };
  /** Checks one lower-cased word, splitting contractions at apostrophes. */
  const check = (word: string) => {
    for (const part of word.split(/['\u2019]/u).filter((p) => p !== "")) if (!isKnown(part)) report(part);
  };

  let initial = true;
  for (const raw of sentence.split(/\s+/)) {
    const startsSentence = initial || OPENING_QUOTE.test(raw);
    initial = endsSentence(raw) || /:$/.test(raw);
    const token = trimEdges(raw);
    // The blank, bare punctuation and numbers carry no vocabulary.
    if (!/\p{L}/u.test(token)) continue;
    if (!startsSentence && isCapitalised(token)) continue; // a name

    const taga = /^taga-(.+)$/iu.exec(token);
    if (taga) {
      // "taga-Maynila": the origin prefix and the place are separate words; a capitalised place is a name.
      if (!isCapitalised(taga[1])) check(taga[1].toLocaleLowerCase("en"));
      continue;
    }
    check(token.toLocaleLowerCase("en"));
  }
  return unknown;
}

/**
 * One message per unknown word in the course's grammar content, e.g.
 * `pattern um-aspect example 1: "Kumain ako ng isda." uses unknown "isda"`. Each pattern is
 * checked against the words known at its teaching lesson, so a lesson-1 pattern cannot lean on a
 * lesson-2 word.
 */
export function grammarVocabIssues(course: CourseDefinition, tables: readonly VerbTableData[]): string[] {
  const issues: string[] = [];
  const skills = course.units.flatMap((u) => u.skills);

  for (const pattern of course.grammar) {
    const skill = skills.find((s) => s.lessons.some((l) => l.teaches.includes(pattern.id)));
    const lessonIndex = skill?.lessons.findIndex((l) => l.teaches.includes(pattern.id)) ?? -1;
    if (!skill) {
      issues.push(`pattern ${pattern.id} is not taught by any lesson`);
      continue;
    }
    const known = knownWordsUpTo(course, skill.slug, lessonIndex);
    const check = (where: string, sentence: string) => {
      for (const word of unknownWords(sentence, known, tables))
        issues.push(`pattern ${pattern.id} ${where}: "${sentence}" uses unknown "${word}"`);
    };

    pattern.examples.forEach(([tl], i) => check(`example ${i + 1}`, tl));
    // Header cells are column labels, so only body cells are Tagalog content.
    pattern.table?.rows.forEach((row, r) => row.forEach((c, i) => check(`table row ${r + 1} cell ${i + 1}`, c)));
    pattern.drills.frames.forEach(([sentence], i) => check(`frame ${i + 1}`, sentence));
    pattern.drills.transforms.forEach(([source, , , answers], i) => {
      check(`transform ${i + 1} source`, source);
      answers.forEach((answer, a) => check(`transform ${i + 1} answer ${a + 1}`, answer));
    });
    pattern.drills.choices.forEach(([sentence, , options], i) => {
      check(`choice ${i + 1}`, sentence);
      options.forEach((option, o) => check(`choice ${i + 1} option ${o + 1}`, option));
    });
  }
  return issues;
}

/**
 * One message per unknown word in a story, e.g. `story sa-jeep step 4: "Saan ka pupunta?" uses unknown
 * "pupunta"`. A story may use every word its unit teaches (it unlocks with the unit's first lesson, and its
 * glosses cover the rest) and every earlier unit's, plus forms of the verbs those units list. Its Tagalog is
 * the title, the lines (and the words of missing-word and order questions); English prompts, options and
 * translations are not checked. Speaker-match quotes are lines of the story, so they are checked as lines.
 * The story's speakers are names, so their names pass even at the start of a sentence ("Carlo, sa dagat tayo!").
 */
export function storyVocabIssues(
  course: CourseDefinition,
  story: Pick<StoryFile, "slug" | "unit" | "title"> & {
    payload: Pick<StoryPayload, "steps"> & Partial<Pick<StoryPayload, "speakers">>;
  },
  tables: readonly VerbTableData[],
): string[] {
  const at = course.units.findIndex((u) => u.slug === story.unit);
  if (at < 0) return [`story ${story.slug}: unit "${story.unit}" is not in course.yaml`];
  const skills = course.units.slice(0, at + 1).flatMap((u) => u.skills);
  const last = skills.at(-1);
  const known = last ? knownWordsUpTo(course, last.slug, last.lessons.length - 1) : new Set<string>();
  const names = (story.payload.speakers ?? []).flatMap((s) => s.name.toLocaleLowerCase("en").split(/\s+/));
  for (const name of names) known.add(name);
  const roots = new Set(skills.flatMap((s) => s.verbs.map((v) => v.root)));
  const taught = tables.filter((t) => roots.has(t.root));

  const issues: string[] = [];
  const check = (where: string, sentence: string) => {
    for (const word of unknownWords(sentence, known, taught))
      issues.push(`story ${story.slug} ${where}: "${sentence}" uses unknown "${word}"`);
  };
  check("title", story.title);
  story.payload.steps.forEach((step, i) => {
    const where = `step ${i + 1}`;
    if (step.type === "line") check(where, step.tl);
    if (step.type === "missing_word") {
      check(where, step.tl);
      step.options.forEach((option, o) => check(`${where} option ${o + 1}`, option));
    }
    if (step.type === "order") {
      check(where, step.tl);
      step.alternates?.forEach((alternate, a) => check(`${where} alternate ${a + 1}`, alternate));
      step.distractors?.forEach((tile, d) => check(`${where} tile ${d + 1}`, tile));
    }
  });
  return issues;
}
