/**
 * Gathers the facts behind one graded answer for "Explain my answer": what was asked, what the
 * learner gave, the accepted answer closest to it, a word diff, verb-form contrasts against the
 * reviewed verb tables, what grading already said, the grammar patterns the exercise drills, and the
 * course glossary's meanings for the words in play.
 *
 * Pure and server-side: the facts hold accepted answers, so they are only built for an answer that
 * has been graded, and only the explanation assembled from them ever reaches the browser. Answers
 * arrive as stored untrusted JSON; a malformed one is treated as "no answer", never thrown on.
 */
import type { ParsedExercise } from "@/lib/content/schema";
import type { GradeResult } from "@/lib/game/grading";
import type { VerbTableData } from "@/lib/grammar/analyse";
import { VERB_FORMS } from "@/lib/grammar/types";
import { normalizeAnswer } from "@/lib/normalize";
import { closestAnswer, diffTokens, words, type TokenDiff } from "./diff";
import type { ExplainFacts, GlossaryEntry, PatternFact, Verdict } from "./types";
import { glossOf } from "./function-words";
import { contrastVerbs, readingsOf, type VerbContrast, type VerbReading } from "./verbs";

export type FactsContext = {
  verbTables?: readonly VerbTableData[];
  patterns?: readonly PatternFact[];
  /** The course's words; only the entries for words in play are kept. */
  glossary?: readonly GlossaryEntry[];
};

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null;

/** The picked option's index, if the answer is a valid `{ choice }` for `options`. */
function pickedIndex(answer: unknown, options: readonly string[]): number | null {
  if (!isRecord(answer) || !Number.isInteger(answer.choice)) return null;
  const choice = answer.choice as number;
  return choice >= 0 && choice < options.length ? choice : null;
}

/** Tapped tokens joined, or typed text; null when the answer has neither. */
function textOf(answer: unknown): string | null {
  if (!isRecord(answer)) return null;
  if (Array.isArray(answer.tokens)) {
    return answer.tokens.every((t) => typeof t === "string") ? (answer.tokens as string[]).join(" ") : null;
  }
  return typeof answer.text === "string" ? answer.text : null;
}

/** The parts of the facts that depend on the exercise type. */
type Shape = {
  task: string;
  answerLang: "tl" | "en";
  given: string | null;
  /** Accepted answers to diff against (sentences or single words); empty for choices and tables. */
  accepted: string[];
  /** The right option or form when there is nothing to diff. */
  expected: string;
  cells?: ExplainFacts["cells"];
};

/** The other language: a Tagalog prompt is answered in English and the other way round. */
const answerLangOf = (promptLang: "tl" | "en") => (promptLang === "tl" ? "en" : "tl");

function shapeOf(ex: ParsedExercise, answer: unknown, grade: GradeResult): Shape {
  const option = (options: string[]) => {
    const i = pickedIndex(answer, options);
    return i === null ? null : options[i];
  };
  switch (ex.type) {
    case "select_translation": {
      const p = ex.payload;
      const expected = p.options[p.answerIndex];
      return {
        task: `Translate "${p.prompt}"`,
        answerLang: answerLangOf(p.promptLang),
        given: option(p.options),
        accepted: [],
        expected,
      };
    }
    case "fill_blank": {
      const p = ex.payload;
      return {
        task: `Complete "${p.sentence}" (${p.translation})`,
        answerLang: "tl",
        given: option(p.options),
        accepted: [],
        expected: p.options[p.answerIndex],
      };
    }
    case "listen_select": {
      const p = ex.payload;
      return {
        task: `Pick the meaning of "${p.audio}"`,
        answerLang: "en",
        given: option(p.options),
        accepted: [],
        expected: p.options[p.answerIndex],
      };
    }
    case "dialogue": {
      const p = ex.payload;
      const last = p.lines[p.lines.length - 1];
      return {
        task: `Choose the reply to "${last.tl}" (${last.en})`,
        answerLang: "tl",
        given: option(p.options),
        accepted: [],
        expected: p.options[p.answerIndex],
      };
    }
    case "word_bank": {
      const p = ex.payload;
      const accepted = [p.answer, ...(p.alternates ?? [])].map((seq) => seq.join(" "));
      return {
        task: `Translate "${p.prompt}"`,
        answerLang: answerLangOf(p.promptLang),
        given: textOf(answer),
        accepted,
        expected: accepted[0],
      };
    }
    case "type_translation": {
      const p = ex.payload;
      return {
        task: `Translate "${p.prompt}"`,
        answerLang: answerLangOf(p.promptLang),
        given: textOf(answer),
        accepted: p.answers,
        expected: p.answers[0],
      };
    }
    case "speak": {
      const p = ex.payload;
      const transcript = isRecord(answer) && typeof answer.transcript === "string" ? answer.transcript : null;
      return {
        task: `Say "${p.text}" (${p.translation})`,
        answerLang: "tl",
        given: transcript,
        accepted: [p.text],
        expected: p.text,
      };
    }
    case "match_pairs":
      return {
        task: "Match each word to its meaning",
        answerLang: "en",
        given: null,
        accepted: [],
        expected: grade.correctAnswer,
      };
    case "conjugate": {
      const p = ex.payload;
      return {
        task: `Fill in "${p.sentence}" (${p.translation}) with a form of ${p.root}`,
        answerLang: "tl",
        given: textOf(answer),
        accepted: p.answers,
        expected: p.answers[0],
      };
    }
    case "find_root": {
      const p = ex.payload;
      const given = p.mode === "choice" ? option(p.options ?? []) : textOf(answer);
      return { task: `Find the root of "${p.word}"`, answerLang: "tl", given, accepted: [], expected: p.root };
    }
    case "transform": {
      const p = ex.payload;
      const accepted = p.answers.map((seq) => seq.join(" "));
      return {
        task: `${p.instruction} "${p.source}" (${p.sourceEn})`,
        answerLang: "tl",
        given: textOf(answer),
        accepted,
        expected: accepted[0],
      };
    }
    case "paradigm": {
      const p = ex.payload;
      const filled = isRecord(answer) && isRecord(answer.cells) ? answer.cells : {};
      const cells = p.cells
        .filter((c) => (grade.wrongCells ?? []).includes(c.form))
        .map((c) => ({
          form: c.form,
          given: typeof filled[c.form] === "string" ? normalizeAnswer(filled[c.form] as string) : "",
          expected: c.value,
        }));
      return {
        task: `Fill in the table for ${p.root} (${p.en})`,
        answerLang: "tl",
        given: null,
        accepted: [],
        expected: grade.correctAnswer,
        cells,
      };
    }
  }
}

const verdictOf = (grade: GradeResult): Verdict => (!grade.correct ? "wrong" : grade.typo ? "typo" : "correct");

/** The facts for `answer` to `ex`, graded as `grade` (see the module comment). */
export function gatherFacts(
  ex: ParsedExercise,
  answer: unknown,
  grade: GradeResult,
  ctx: FactsContext = {},
): ExplainFacts {
  const tables = ctx.verbTables ?? [];
  const shape = shapeOf(ex, answer, grade);
  const tagalog = shape.answerLang === "tl";
  const given = shape.given !== null && normalizeAnswer(shape.given) !== "" ? shape.given : null;
  const expected = given !== null && shape.accepted.length ? closestAnswer(given, shape.accepted) : shape.expected;
  const related = (g: string, e: string) => contrastVerbs(g, e, tables) !== null;
  const byWord = meaningsByWord(ctx.glossary ?? []);
  const isWord = (w: string) => byWord.has(w) || glossOf(w) !== null || readingsOf(w, tables).length > 0;

  let diff: TokenDiff | null = null;
  const verbs: VerbContrast[] = [];
  if (given !== null && shape.accepted.length) {
    diff = diffTokens(given, expected, tagalog ? { related, isWord } : {});
    for (const s of diff.swapped) {
      const contrast = s.kind === "related" ? contrastVerbs(s.given, s.expected, tables) : null;
      if (contrast) verbs.push(contrast);
    }
  } else if (given !== null && tagalog) {
    const contrast = contrastVerbs(given, expected, tables);
    if (contrast) verbs.push(contrast);
  }
  // A conjugate drill asks for one form; of the answer's readings (kumain is infinitive and past), name that one.
  if (ex.type === "conjugate") {
    for (const v of verbs)
      if (v.expected.forms.includes(ex.payload.form)) v.expected = { ...v.expected, forms: [ex.payload.form] };
  }
  const cells = shape.cells ?? [];
  for (const cell of cells) {
    const contrast = contrastVerbs(cell.given, cell.expected, tables);
    if (contrast) verbs.push(contrast);
  }

  // Name the verbs in a right answer (at most two, each verb and affix once).
  const answerVerbs: VerbReading[] = [];
  if (tagalog && grade.correct) {
    for (const word of words(expected)) {
      const [first] = readingsOf(word, tables);
      if (first && !answerVerbs.some((r) => r.root === first.root && r.affix === first.affix)) answerVerbs.push(first);
      if (answerVerbs.length === 2) break;
    }
  }

  return {
    verdict: verdictOf(grade),
    type: ex.type,
    task: shape.task,
    answerLang: shape.answerLang,
    given,
    expected,
    correctAnswer: grade.correctAnswer,
    known: grade.explanation ?? null,
    diff,
    verbs,
    answerVerbs,
    cells,
    patterns: [...(ctx.patterns ?? [])],
    meanings: meaningsInPlay(ctx.glossary ?? [], byWord, tagalog, given, expected),
  };
}

/** Tagalog word (normalised) → its meanings; words spelled the same share one entry ("year; age"). */
function meaningsByWord(glossary: readonly GlossaryEntry[]): Map<string, string> {
  const byWord = new Map<string, string>();
  for (const { tl, en } of glossary) {
    const key = normalizeAnswer(tl);
    const known = byWord.get(key);
    if (known === undefined) byWord.set(key, en);
    else if (!known.split("; ").includes(en)) byWord.set(key, `${known}; ${en}`);
  }
  return byWord;
}

/** English meanings split into alternatives ("eat; consume" → both), normalised. */
const englishKeys = (en: string) => en.split(/[;,/]/).map(normalizeAnswer).filter(Boolean);

/**
 * The glossary entries for the words in play, in order and once each: every Tagalog word of the
 * learner's answer and then the accepted one; for an English answer, the entry whose meaning is the
 * learner's (so a picked "take care" can be named as ingat).
 */
function meaningsInPlay(
  glossary: readonly GlossaryEntry[],
  byWord: ReadonlyMap<string, string>,
  tagalog: boolean,
  given: string | null,
  expected: string,
): GlossaryEntry[] {
  const found: GlossaryEntry[] = [];
  const add = (entry: GlossaryEntry | undefined) => {
    if (entry && !found.some((f) => f.tl === entry.tl)) found.push(entry);
  };
  if (tagalog) {
    for (const word of [...words(given ?? ""), ...words(expected)]) {
      const en = byWord.get(word);
      add(en === undefined ? undefined : { tl: word, en });
    }
  } else if (given !== null) {
    const key = normalizeAnswer(given);
    const entry = glossary.find((g) => englishKeys(g.en).includes(key));
    add(entry && { tl: normalizeAnswer(entry.tl), en: entry.en });
  }
  return found;
}

/**
 * A normalised key for `answer`, so the same answer typed with other capitals, accents or
 * punctuation shares one cached explanation: `text:<words>`, `choice:<n>`, `cells:<form=value;...>`
 * (in table order), `skip`, `done` or `none`.
 */
export function answerKey(ex: ParsedExercise, answer: unknown): string {
  if (ex.type === "paradigm") {
    const cells = isRecord(answer) && isRecord(answer.cells) ? answer.cells : {};
    const parts = VERB_FORMS.filter((f) => typeof cells[f] === "string").map(
      (f) => `${f}=${normalizeAnswer(cells[f] as string)}`,
    );
    return `cells:${parts.join(";")}`;
  }
  if (!isRecord(answer)) return "none";
  if (answer.skipped === true) return "skip";
  if (answer.completed === true) return "done";
  if (Number.isInteger(answer.choice)) return `choice:${answer.choice as number}`;
  const text = textOf(answer) ?? (typeof answer.transcript === "string" ? answer.transcript : null);
  return text === null ? "none" : `text:${normalizeAnswer(text)}`;
}
