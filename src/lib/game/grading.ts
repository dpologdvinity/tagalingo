/**
 * Answer grading. Pure and shared by the server action (authoritative) and tests.
 *
 * Learners' answers arrive as untrusted JSON; anything that does not match the expected shape
 * is graded as wrong rather than throwing, so a tampered request can't crash a lesson.
 */
import type { ParsedExercise } from "@/lib/content/schema";
import { analyse, type VerbTableData } from "@/lib/grammar/analyse";
import { FORM_LABEL, VERB_FORMS, type Affix, type VerbForm } from "@/lib/grammar/types";
import { normalizeAnswer } from "@/lib/normalize";

// Re-exported so existing `@/lib/game/grading` imports keep working.
export { normalizeAnswer };

export type GradeResult = {
  correct: boolean;
  /** Human-readable correct answer, shown in the feedback sheet. */
  correctAnswer: string;
  /** True when a typed answer was accepted despite a one-letter typo. */
  typo?: boolean;
  /** True when a speaking exercise was skipped ("can't speak now"): counts as done, no penalty. */
  skipped?: boolean;
  /** Why a wrong answer is wrong (wrong verb form, known mistake, per-option note or hint). */
  explanation?: string;
  /** Paradigm only: the hidden cells the learner filled wrongly, in table order. */
  wrongCells?: VerbForm[];
};

/** Extra data the server loads to explain mistakes; all optional so grading stays pure and testable. */
export type GradeContext = {
  /** Reviewed verb tables, used to recognise a correctly spelled but wrong form of the same verb. */
  verbTables?: readonly VerbTableData[];
  /** Course-wide common mistakes as [answer, why] pairs, used when the exercise lists none. */
  patternMistakes?: readonly [string, string][];
  /** Known course words (see `knownWordCheck`): a typed word that is one is never forgiven as a typo. */
  isWord?: (word: string) => boolean;
};

/** Classic edit distance (insert/delete/substitute), O(n·m) with a single row. */
export function levenshtein(a: string, b: string): number {
  if (a === b) return 0;
  const row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let prev = row[0];
    row[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const tmp = row[j];
      row[j] = Math.min(row[j] + 1, row[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1));
      prev = tmp;
    }
  }
  return row[b.length];
}

/** 0–1 similarity of two normalised strings (1 = identical). */
export function similarity(a: string, b: string): number {
  const x = normalizeAnswer(a);
  const y = normalizeAnswer(b);
  const longest = Math.max(x.length, y.length);
  return longest === 0 ? 1 : 1 - levenshtein(x, y) / longest;
}

/** How a wrong verb form is named: the aspects in table order, then the infinitive / command. */
const WRONG_FORM_ORDER: readonly VerbForm[] = [...VERB_FORMS.filter((f) => f !== "infinitive"), "infinitive"];

/** Speech recognition mishears small things; this much similarity counts as saying it right. */
export const SPEECH_MATCH_THRESHOLD = 0.75;

/** Answers shorter than this must be exact (after normalisation): "oo" vs "o" is not a typo. */
const TYPO_MIN_LENGTH = 5;

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null;

function choiceOf(answer: unknown): number | null {
  return isRecord(answer) && Number.isInteger(answer.choice) ? (answer.choice as number) : null;
}

/** True when `answer` is `{ text }` and its normalised text equals one of `accepted`. */
function textMatches(answer: unknown, accepted: string[]): boolean {
  if (!isRecord(answer) || typeof answer.text !== "string") return false;
  const given = normalizeAnswer(answer.text);
  return given !== "" && accepted.some((a) => normalizeAnswer(a) === given);
}

/** The learner's free-form answer as one string: tapped tokens joined, or typed text; null if neither. */
function givenText(answer: unknown): string | null {
  if (!isRecord(answer)) return null;
  if (Array.isArray(answer.tokens) && answer.tokens.every((t) => typeof t === "string")) {
    return (answer.tokens as string[]).join(" ");
  }
  return typeof answer.text === "string" ? answer.text : null;
}

const formLabels = (forms: readonly VerbForm[]) =>
  WRONG_FORM_ORDER.filter((form) => forms.includes(form))
    .map((form) => FORM_LABEL[form].en)
    .join(" and ");

/** Describe a recognised form when none of the word's readings match the target. */
function wrongFormOf(
  word: string,
  root: string,
  affix: Affix,
  targets: readonly VerbForm[],
  tables: readonly VerbTableData[],
): { labels: string; canonical: string } | null {
  const readings = analyse(word, tables).filter((a) => a.root === root && a.affix === affix);
  if (!readings.length || readings.some((a) => targets.includes(a.form))) return null;
  return { labels: formLabels(readings.map((a) => a.form)), canonical: readings[0].canonical };
}

/** Common `-um-` spelling slips on a consonant-initial root (`umkain`, future `kukain`). */
function umHint(givenNorm: string, root: string, target: VerbForm): string | undefined {
  const rootNorm = normalizeAnswer(root);
  if (!rootNorm || /^[aeiou]/.test(rootNorm)) return undefined;
  const misplacedUm = givenNorm === `um${rootNorm}`;
  const onset = /^ng[aeiou]/.test(rootNorm) ? "ng" : rootNorm[0];
  if (target === "contemplated" && (misplacedUm || givenNorm === `${onset}u${rootNorm}`))
    return "For the future, repeat the root's first syllable";
  if (!misplacedUm || target === "recent") return undefined;
  return target === "incompleted"
    ? "Put -um- after the opening consonant and repeat the root's first syllable"
    : "Put -um- after the root's opening consonant";
}

/** Verb-form feedback for a wrong `paradigm` cell against the verb's approved tables. */
function explainParadigm(
  ex: Extract<ParsedExercise, { type: "paradigm" }>,
  answer: unknown,
  tables: readonly VerbTableData[],
): string | undefined {
  if (!tables.length || !isRecord(answer) || !isRecord(answer.cells)) return undefined;
  const { root, affix, cells } = ex.payload;
  for (const c of cells) {
    if (!c.hidden) continue;
    const raw = answer.cells[c.form];
    if (typeof raw !== "string") continue;
    const givenNorm = normalizeAnswer(raw);
    if (!givenNorm || givenNorm === normalizeAnswer(c.value)) continue;
    const label = FORM_LABEL[c.form].en;
    const wrong = wrongFormOf(raw, root, affix, [c.form], tables);
    if (wrong) return `${wrong.canonical} is the ${wrong.labels} form. The ${label} cell takes ${c.value}.`;
    if (givenNorm === normalizeAnswer(root)) return `${root} is the bare root. The ${label} cell takes ${c.value}.`;
    const hint = affix === "um" ? umHint(givenNorm, root, c.form) : undefined;
    if (hint) return `${hint} to get ${c.value}.`;
  }
  return undefined;
}

/** Verb-form feedback for sentence answers (`transform`, `word_bank`, `type_translation`). */
function explainSentenceVerb(
  ex: ParsedExercise,
  text: string,
  tables: readonly VerbTableData[],
  expectedAnswer?: string,
): string | undefined {
  if (!tables.length) return undefined;
  const expected =
    expectedAnswer ??
    (ex.type === "transform"
      ? ex.payload.answers[0]?.join(" ")
      : ex.type === "word_bank" && ex.payload.promptLang === "en"
        ? ex.payload.answer.join(" ")
        : ex.type === "type_translation" && ex.payload.promptLang === "en"
          ? ex.payload.answers[0]
          : undefined);
  if (!expected) return undefined;
  const givenTokens = normalizeAnswer(text).split(" ").filter(Boolean);
  for (const tok of normalizeAnswer(expected).split(" ").filter(Boolean)) {
    const analyses = analyse(tok, tables);
    if (!analyses.length || givenTokens.includes(tok)) continue;
    for (const a of analyses) {
      const targetForms = analyses
        .filter((reading) => reading.root === a.root && reading.affix === a.affix)
        .map((reading) => reading.form);
      const targetLabel = formLabels(targetForms);
      for (const g of givenTokens) {
        const wrong = wrongFormOf(g, a.root, a.affix, targetForms, tables);
        if (wrong)
          return `You used ${wrong.canonical} (${wrong.labels}). The answer uses ${a.canonical} (${targetLabel}).`;
        if (g === normalizeAnswer(a.root))
          return `${a.root} is the bare root. The answer uses ${a.canonical} (${targetLabel}).`;
        const hint = a.affix === "um" ? umHint(g, a.root, a.form) : undefined;
        if (hint) return `${hint} to get ${a.canonical}.`;
      }
    }
  }
  return undefined;
}

/**
 * Explains a wrong answer. Precedence: wrong form of the same verb (`conjugate` / `paradigm`),
 * then a known mistake (the exercise's own list before the course-wide one), then sentence-verb or
 * bare-root/`-um-` hints, then the per-option `why`, then the find_root hint.
 */
function explain(ex: ParsedExercise, answer: unknown, ctx: GradeContext): string | undefined {
  const tables = ctx.verbTables ?? [];
  const text = givenText(answer);
  if (ex.type === "conjugate" && text !== null) {
    const { root, affix, form: target, answers } = ex.payload;
    const wrong = wrongFormOf(text, root, affix, [target], tables);
    if (wrong)
      return `That's the ${wrong.labels} form (${wrong.canonical}). The ${FORM_LABEL[target].en} is ${answers[0]}.`;
  }
  if (ex.type === "paradigm") {
    const para = explainParadigm(ex, answer, tables);
    if (para) return para;
  }
  if (text !== null && normalizeAnswer(text) !== "") {
    const given = normalizeAnswer(text);
    const own = "mistakes" in ex.payload ? (ex.payload.mistakes ?? []).map((m) => [m.answer, m.why] as const) : [];
    const known = own.find(([a]) => normalizeAnswer(a) === given);
    const hit = known ?? (ctx.patternMistakes ?? []).find(([a]) => normalizeAnswer(a) === given);
    if (hit) return hit[1];

    if (ex.type === "conjugate") {
      const { root, affix, form: target, answers } = ex.payload;
      if (given === normalizeAnswer(root))
        return `That's the bare root (${root}). The ${FORM_LABEL[target].en} is ${answers[0]}.`;
      const hint = affix === "um" ? umHint(given, root, target) : undefined;
      if (hint) return `${hint} to get ${answers[0]}.`;
    }
    const sentenceHint = explainSentenceVerb(ex, text, tables);
    if (sentenceHint) return sentenceHint;
  }
  if ("why" in ex.payload && ex.payload.why) {
    const choice = choiceOf(answer);
    const why = choice === null ? null : ex.payload.why[choice];
    if (why) return why;
  }
  return ex.type === "find_root" ? ex.payload.hint : undefined;
}

/** Grades `answer` and, when wrong, attaches an explanation. Never throws on malformed answers. */
export function gradeAnswer(ex: ParsedExercise, answer: unknown, ctx: GradeContext = {}): GradeResult {
  const result = gradeCore(ex, answer, ctx);
  // A one-character change can produce a different verb form or a known aspect spelling slip.
  if (
    result.typo &&
    ex.type === "type_translation" &&
    ex.payload.promptLang === "en" &&
    isRecord(answer) &&
    typeof answer.text === "string"
  ) {
    const explanation = explainSentenceVerb(ex, answer.text, ctx.verbTables ?? [], result.correctAnswer);
    if (explanation) return { correct: false, correctAnswer: result.correctAnswer, explanation };
  }
  if (result.correct) return result;
  const explanation = explain(ex, answer, ctx);
  return explanation === undefined ? result : { ...result, explanation };
}

/**
 * Whether `given` differs from `accepted` by a different real word (siya for sila, bahay for buhay),
 * which is a meaning error, not a typo. Only same-length token lists are compared token by token.
 */
function swapsRealWord(given: string, accepted: string, isWord?: (word: string) => boolean): boolean {
  if (!isWord) return false;
  const g = given.split(" ");
  const a = accepted.split(" ");
  return g.length === a.length && g.some((token, i) => token !== a[i] && isWord(token));
}

function gradeCore(ex: ParsedExercise, answer: unknown, ctx: GradeContext = {}): GradeResult {
  switch (ex.type) {
    case "select_translation": {
      const correctAnswer = ex.payload.options[ex.payload.answerIndex];
      return { correct: choiceOf(answer) === ex.payload.answerIndex, correctAnswer };
    }
    case "fill_blank": {
      const word = ex.payload.options[ex.payload.answerIndex];
      return {
        correct: choiceOf(answer) === ex.payload.answerIndex,
        correctAnswer: ex.payload.sentence.replace("___", word),
      };
    }
    case "word_bank": {
      const correctAnswer = ex.payload.answer.join(" ");
      const tokens =
        isRecord(answer) && Array.isArray(answer.tokens) && answer.tokens.every((t) => typeof t === "string")
          ? (answer.tokens as string[])
          : null;
      if (!tokens) return { correct: false, correctAnswer };
      const given = normalizeAnswer(tokens.join(" "));
      const accepted = [ex.payload.answer, ...(ex.payload.alternates ?? [])].map((seq) =>
        normalizeAnswer(seq.join(" ")),
      );
      return { correct: accepted.includes(given), correctAnswer };
    }
    case "match_pairs": {
      const correctAnswer = ex.payload.pairs.map((p) => `${p.tl} = ${p.en}`).join(", ");
      return { correct: isRecord(answer) && answer.completed === true, correctAnswer };
    }
    case "listen_select":
      return {
        correct: choiceOf(answer) === ex.payload.answerIndex,
        correctAnswer: `${ex.payload.audio} (${ex.payload.options[ex.payload.answerIndex]})`,
      };
    case "dialogue":
      return {
        correct: choiceOf(answer) === ex.payload.answerIndex,
        correctAnswer: `${ex.payload.options[ex.payload.answerIndex]} (${ex.payload.replyEn})`,
      };
    case "speak": {
      const correctAnswer = ex.payload.text;
      if (isRecord(answer) && answer.skipped === true) return { correct: true, skipped: true, correctAnswer };
      if (!isRecord(answer) || typeof answer.transcript !== "string") return { correct: false, correctAnswer };
      const heard = normalizeAnswer(answer.transcript);
      const target = normalizeAnswer(ex.payload.text);
      // Recognisers often add filler ("ah …") around a correct sentence; accept the full
      // sentence inside the transcript for multi-word targets. Short phrases must match closely.
      const contained = target.includes(" ") && ` ${heard} `.includes(` ${target} `);
      return {
        correct: heard.length > 0 && (contained || similarity(heard, target) >= SPEECH_MATCH_THRESHOLD),
        correctAnswer,
      };
    }
    case "type_translation": {
      const correctAnswer = ex.payload.answers[0];
      if (!isRecord(answer) || typeof answer.text !== "string") return { correct: false, correctAnswer };
      const given = normalizeAnswer(answer.text);
      if (!given) return { correct: false, correctAnswer };
      const accepted = ex.payload.answers.map(normalizeAnswer);
      if (accepted.includes(given)) return { correct: true, correctAnswer };
      const nearMiss = accepted.find(
        (a) =>
          a.length >= TYPO_MIN_LENGTH &&
          levenshtein(a, given) === 1 &&
          !(ex.payload.promptLang === "en" && swapsRealWord(given, a, ctx.isWord)),
      );
      if (nearMiss !== undefined) {
        return { correct: true, typo: true, correctAnswer: ex.payload.answers[accepted.indexOf(nearMiss)] };
      }
      return { correct: false, correctAnswer };
    }
    // Morphology is strict: no typo tolerance, but normalisation still ignores case, accents and hyphens.
    case "conjugate": {
      const correctAnswer = ex.payload.answers[0]!;
      return { correct: textMatches(answer, ex.payload.answers), correctAnswer };
    }
    case "find_root": {
      const { mode, options, root } = ex.payload;
      // Options may differ from the root by case/spacing (the schema allows it), so compare normalised.
      const chosen = mode === "choice" ? options?.[choiceOf(answer) ?? -1] : undefined;
      const correct =
        mode === "choice"
          ? chosen !== undefined && normalizeAnswer(chosen) === normalizeAnswer(root)
          : textMatches(answer, [root]);
      return { correct, correctAnswer: root };
    }
    case "transform": {
      const correctAnswer = ex.payload.answers[0]!.join(" ");
      const given = givenText(answer);
      if (given === null) return { correct: false, correctAnswer };
      return {
        correct: ex.payload.answers.some((a) => normalizeAnswer(a.join(" ")) === normalizeAnswer(given)),
        correctAnswer,
      };
    }
    case "paradigm": {
      const hidden = ex.payload.cells.filter((c) => c.hidden);
      const given = isRecord(answer) && isRecord(answer.cells) ? answer.cells : {};
      const wrongCells = hidden
        .filter(
          (c) =>
            typeof given[c.form] !== "string" || normalizeAnswer(given[c.form] as string) !== normalizeAnswer(c.value),
        )
        .map((c) => c.form);
      const correctAnswer = hidden.map((c) => c.value).join(", ");
      return wrongCells.length === 0 ? { correct: true, correctAnswer } : { correct: false, correctAnswer, wrongCells };
    }
  }
}
