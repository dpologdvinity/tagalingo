import { describe, expect, it } from "vitest";
import { parseExercise, type ExerciseType } from "@/lib/content/schema";
import { gradeAnswer } from "@/lib/game/grading";
import type { VerbTableData } from "@/lib/grammar/analyse";
import { answerKey, gatherFacts } from "./facts";
import type { PatternFact } from "./types";

const kain: VerbTableData = {
  root: "kain",
  affix: "um",
  en: "eat",
  forms: {
    infinitive: ["kumain"],
    completed: ["kumain"],
    incompleted: ["kumakain"],
    contemplated: ["kakain"],
    recent: ["kakakain"],
  },
};
const pattern: PatternFact = {
  slug: "um-verbs",
  title: "-um- verbs",
  rule: "Put -um- after the first consonant.",
  examples: [
    ["Kumain ako.", "I ate."],
    ["Bumasa siya.", "She read."],
  ],
};
const ctx = { verbTables: [kain], patterns: [pattern] };

/** Grade `answer` like the server does (with the verb tables) and gather the facts. */
function facts(type: ExerciseType, payload: unknown, answer: unknown) {
  const ex = parseExercise(type, payload);
  return gatherFacts(ex, answer, gradeAnswer(ex, answer, ctx), ctx);
}

const wordBank = {
  prompt: "I ate fish.",
  promptLang: "en",
  answer: ["Kumain", "ako", "ng", "isda"],
  alternates: [["Kumain", "ng", "isda", "ako"]],
  distractors: ["sa", "kumakain"],
};

describe("gatherFacts", () => {
  it("diffs built words against the closest accepted order and names a missing marker", () => {
    const f = facts("word_bank", wordBank, { tokens: ["Kumain", "ako", "isda"] });
    expect(f).toMatchObject({
      verdict: "wrong",
      type: "word_bank",
      task: 'Translate "I ate fish."',
      answerLang: "tl",
      given: "Kumain ako isda",
      expected: "Kumain ako ng isda",
      correctAnswer: "Kumain ako ng isda",
    });
    expect(f.diff?.missing).toEqual(["ng"]);
    expect(f.patterns).toEqual([pattern]);
  });

  it("names another form of the same verb as a verb contrast", () => {
    const f = facts("word_bank", wordBank, { tokens: ["Kumakain", "ako", "ng", "isda"] });
    expect(f.diff?.swapped).toEqual([{ given: "kumakain", expected: "kumain", kind: "related" }]);
    expect(f.verbs).toHaveLength(1);
    expect(f.verbs[0]).toMatchObject({ root: "kain", differs: ["aspect"] });
    // Grading's own verb note travels along as what is already known.
    expect(f.known).toMatch(/kumakain/);
  });

  it("answers in English are diffed but get no Tagalog verb analysis", () => {
    const f = facts(
      "type_translation",
      { prompt: "Kumain ako.", promptLang: "tl", answers: ["I ate."] },
      { text: "I eat." },
    );
    expect(f).toMatchObject({ answerLang: "en", given: "I eat.", expected: "I ate.", verbs: [], answerVerbs: [] });
    expect(f.diff?.swapped).toEqual([{ given: "eat", expected: "ate", kind: "word" }]);
  });

  it("marks an accepted typo and a right answer, naming the verb forms in the answer", () => {
    const typo = facts(
      "type_translation",
      { prompt: "I am eating.", promptLang: "en", answers: ["Kumakain ako"] },
      { text: "Kumakan ako" },
    );
    expect(typo.verdict).toBe("typo");
    expect(typo.diff?.swapped).toEqual([{ given: "kumakan", expected: "kumakain", kind: "typo" }]);
    const right = facts("word_bank", wordBank, { tokens: wordBank.answer });
    expect(right.verdict).toBe("correct");
    expect(right.answerVerbs).toEqual([
      { root: "kain", en: "eat", affix: "um", forms: ["infinitive", "completed"], canonical: "kumain" },
    ]);
  });

  it("uses the picked option for choices, with the option's why as what is known", () => {
    const f = facts(
      "fill_blank",
      {
        sentence: "Pumunta ako ___ palengke.",
        translation: "I went to the market.",
        options: ["sa", "ang", "ng"],
        answerIndex: 0,
        why: [null, "ang marks the topic, not a place.", "ng is not used for places."],
      },
      { choice: 1 },
    );
    expect(f).toMatchObject({
      given: "ang",
      expected: "sa",
      correctAnswer: "Pumunta ako sa palengke.",
      known: "ang marks the topic, not a place.",
      task: 'Complete "Pumunta ako ___ palengke." (I went to the market.)',
      diff: null,
    });
  });

  it("contrasts a wrong conjugation with the asked form", () => {
    const f = facts(
      "conjugate",
      {
        sentence: "___ ako kahapon.",
        translation: "I ate yesterday.",
        root: "kain",
        affix: "um",
        form: "completed",
        answers: ["kumain"],
      },
      { text: "kakain" },
    );
    // kumain is also the infinitive, but the exercise asks for the past, so only that form is named.
    expect(f.verbs[0]).toMatchObject({ differs: ["aspect"], expected: { canonical: "kumain", forms: ["completed"] } });
    expect(f.task).toBe('Fill in "___ ako kahapon." (I ate yesterday.) with a form of kain');
  });

  it("lists a paradigm's wrong cells with what each should be", () => {
    const f = facts(
      "paradigm",
      {
        root: "kain",
        affix: "um",
        en: "eat",
        cells: [
          { form: "completed", value: "kumain", hidden: true },
          { form: "incompleted", value: "kumakain", hidden: true },
          { form: "contemplated", value: "kakain", hidden: false },
        ],
        distractors: ["kakain"],
      },
      { cells: { completed: "kumain", incompleted: "kakain" } },
    );
    expect(f.cells).toEqual([{ form: "incompleted", given: "kakain", expected: "kumakain" }]);
    expect(f.verbs[0]).toMatchObject({ differs: ["aspect"] });
    expect(f.given).toBeNull();
  });

  it("has no given text for a speaking skip or match pairs", () => {
    expect(facts("speak", { text: "Salamat po.", translation: "Thank you." }, { skipped: true }).given).toBeNull();
    const pairs = [
      { tl: "isda", en: "fish" },
      { tl: "kanin", en: "rice" },
      { tl: "tubig", en: "water" },
    ];
    expect(facts("match_pairs", { pairs }, { completed: true }).given).toBeNull();
  });

  it("treats a malformed answer as no answer instead of throwing", () => {
    expect(facts("word_bank", wordBank, { tokens: [1, 2] }).given).toBeNull();
    expect(
      facts(
        "fill_blank",
        { sentence: "___ ka?", translation: "You?", options: ["a", "b"], answerIndex: 0 },
        { choice: 9 },
      ).given,
    ).toBeNull();
  });
});

describe("gatherFacts with the course glossary", () => {
  const glossary = [
    { tl: "gutom", en: "hungry" },
    { tl: "Ingat", en: "take care" },
    { tl: "kumusta", en: "how are you" },
    { tl: "magandang umaga", en: "good morning" },
  ];

  it("keeps the meanings of the Tagalog words on both sides", () => {
    const ex = parseExercise("word_bank", {
      prompt: "I'm hungry.",
      promptLang: "en",
      answer: ["Gutom", "ako"],
      distractors: ["ingat"],
    });
    const answer = { tokens: ["ingat", "ako"] };
    const f = gatherFacts(ex, answer, gradeAnswer(ex, answer), { glossary });
    expect(f.meanings).toEqual([
      { tl: "ingat", en: "take care" },
      { tl: "gutom", en: "hungry" },
    ]);
  });

  it("joins the meanings of words spelled the same instead of dropping one", () => {
    const ex = parseExercise("type_translation", { prompt: "the year", promptLang: "en", answers: ["taon"] });
    const answer = { text: "taon" };
    const homonyms = [
      { tl: "taon", en: "year" },
      { tl: "Taon", en: "age (in years)" },
    ];
    const f = gatherFacts(ex, answer, gradeAnswer(ex, answer), { glossary: homonyms });
    expect(f.meanings).toEqual([{ tl: "taon", en: "year; age (in years)" }]);
  });

  it("maps a picked English option back to its Tagalog word", () => {
    const ex = parseExercise("select_translation", {
      prompt: "Kumusta?",
      promptLang: "tl",
      options: ["how are you", "take care"],
      answerIndex: 0,
    });
    const f = gatherFacts(ex, { choice: 1 }, gradeAnswer(ex, { choice: 1 }), { glossary });
    expect(f.meanings).toEqual([{ tl: "ingat", en: "take care" }]);
  });
});

describe("answerKey", () => {
  const wb = parseExercise("word_bank", wordBank);

  it("normalises the answer, so the same wrong answer typed differently shares one key", () => {
    expect(answerKey(wb, { tokens: ["Kumain", "ako"] })).toBe(answerKey(wb, { tokens: ["kumain", "AKO!"] }));
    expect(answerKey(wb, { tokens: ["Kumain", "ako"] })).not.toBe(answerKey(wb, { tokens: ["ako", "Kumain"] }));
  });

  it("keys choices by index and paradigm cells by form, whatever order they arrive in", () => {
    const fb = parseExercise("fill_blank", {
      sentence: "___ ka?",
      translation: "You?",
      options: ["a", "b"],
      answerIndex: 0,
    });
    expect(answerKey(fb, { choice: 1 })).toBe("choice:1");
    const para = parseExercise("paradigm", {
      root: "kain",
      affix: "um",
      en: "eat",
      cells: [
        { form: "completed", value: "kumain", hidden: true },
        { form: "incompleted", value: "kumakain", hidden: true },
      ],
      distractors: [],
    });
    expect(answerKey(para, { cells: { incompleted: "Kakain", completed: "kumain" } })).toBe(
      answerKey(para, { cells: { completed: "kumain", incompleted: "kakain" } }),
    );
  });
});
