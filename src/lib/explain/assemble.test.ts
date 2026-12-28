import { knownWordCheck } from "./known-words";
import { describe, expect, it } from "vitest";
import { parseExercise, type ExerciseType } from "@/lib/content/schema";
import { gradeAnswer } from "@/lib/game/grading";
import type { VerbTableData } from "@/lib/grammar/analyse";
import { assembleExplanation, MAX_DETAILS } from "./assemble";
import { gatherFacts } from "./facts";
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
  slug: "ng-object",
  title: "ng before the object",
  rule: "The thing an actor-focus verb acts on takes ng.",
  examples: [
    ["Kumain ako ng isda.", "I ate fish."],
    ["Uminom siya ng tubig.", "She drank water."],
  ],
};

function explain(type: ExerciseType, payload: unknown, answer: unknown, patterns = [pattern]) {
  const ex = parseExercise(type, payload);
  const ctx = { verbTables: [kain], patterns };
  return assembleExplanation(gatherFacts(ex, answer, gradeAnswer(ex, answer, ctx), ctx));
}

const wordBank = {
  prompt: "I ate fish.",
  promptLang: "en",
  answer: ["Kumain", "ako", "ng", "isda"],
  distractors: ["sa", "kumakain", "ang"],
};

describe("assembleExplanation", () => {
  it("names a missing marker, says what it does, and links the pattern with another example", () => {
    const e = explain("word_bank", wordBank, { tokens: ["Kumain", "ako", "isda"] });
    expect(e.verdict).toBe("wrong");
    expect(e.source).toBe("rules");
    expect(e.summary).toBe('You left out ng: ng marks the actor or object that is not the topic, and also means "of".');
    expect(e.patterns).toEqual([{ slug: "ng-object", title: "ng before the object", rule: pattern.rule }]);
    // The first card example is the answer itself, so the next one is shown.
    expect(e.example).toEqual({ tl: "Uminom siya ng tubig.", en: "She drank water." });
  });

  it("names a swapped marker with both glosses", () => {
    const e = explain("word_bank", wordBank, { tokens: ["Kumain", "ako", "sa", "isda"] });
    expect(e.summary).toBe("You wrote sa where the answer has ng.");
    expect(e.details).toEqual([
      "sa marks a place, a direction, or the person something is for or to.",
      'ng marks the actor or object that is not the topic, and also means "of".',
    ]);
  });

  it("leads with grading's own note, then adds the verb contrast", () => {
    const e = explain("word_bank", wordBank, { tokens: ["Kumakain", "ako", "ng", "isda"] });
    expect(e.summary).toMatch(/^You used kumakain/);
    expect(e.details).toEqual([
      "kumakain is the present form of kain (eat, -um-); the answer needs the infinitive / command and past, kumain.",
    ]);
  });

  it("calls out word order when only the order is wrong", () => {
    const e = explain("word_bank", wordBank, { tokens: ["ako", "Kumain", "ng", "isda"] });
    expect(e.summary).toBe("You have the right words, but this exercise expects another order.");
    expect(e.details).toEqual([
      "The course's answer puts them in this order: Kumain ako ng isda. Tagalog can move some phrases, so if yours sounds right too, the exercise may just not list it yet.",
    ]);
  });

  it("names a misspelt word and extra words", () => {
    const e = explain("word_bank", wordBank, { tokens: ["Kumain", "ako", "ng", "ang", "isad"] });
    expect(e.summary).toBe("isad is misspelt: it's isda.");
    expect(e.details).toEqual(["ang doesn't belong here; ang marks the topic (the focus) of the sentence."]);
  });

  it("explains a wrong choice with its why, or names the right option without one", () => {
    const fill = {
      sentence: "Pumunta ako ___ palengke.",
      translation: "I went to the market.",
      options: ["sa", "ang"],
      answerIndex: 0,
    };
    const plain = explain("fill_blank", fill, { choice: 1 });
    expect(plain.summary).toBe("You picked ang; the blank needs sa.");
    expect(plain.details).toEqual([
      "ang marks the topic (the focus) of the sentence.",
      "sa marks a place, a direction, or the person something is for or to.",
    ]);
    const withWhy = explain("fill_blank", { ...fill, why: [null, "Places take sa."] }, { choice: 1 });
    expect(withWhy.summary).toBe("Places take sa.");
  });

  it("goes through a paradigm's wrong cells, adding the verb contrast to grading's note", () => {
    const paradigm = {
      root: "kain",
      affix: "um",
      en: "eat",
      cells: [
        { form: "completed", value: "kumain", hidden: true },
        { form: "incompleted", value: "kumakain", hidden: true },
        { form: "contemplated", value: "kakain", hidden: false },
      ],
      distractors: ["kakakain", "kumakan"],
    };
    const known = explain("paradigm", paradigm, { cells: { completed: "kumain", incompleted: "kakakain" } });
    expect(known.summary).toBe("kakakain is the just did form. The present cell takes kumakain.");
    expect(known.details).toEqual([
      "kakakain is the just did form of kain (eat, -um-); the answer needs the present, kumakain.",
    ]);
    const unknown = explain("paradigm", paradigm, { cells: { completed: "kumakan", incompleted: "kumakain" } });
    expect(unknown.summary).toBe("In the past cell you put kumakan; it takes kumain.");
    expect(unknown.details).toEqual([]);
  });

  it("says why a right answer is right, naming its verb", () => {
    const e = explain("word_bank", wordBank, { tokens: wordBank.answer });
    expect(e.verdict).toBe("correct");
    expect(e.summary).toBe("That's right: Kumain ako ng isda.");
    expect(e.details).toEqual(["kumain is the infinitive / command and past form of kain (eat, -um-)."]);
  });

  it("points out the slip in an accepted typo", () => {
    const e = explain(
      "type_translation",
      { prompt: "Thank you very much.", promptLang: "en", answers: ["Maraming salamat"] },
      { text: "Maraming salamt" },
    );
    expect(e.verdict).toBe("typo");
    expect(e.summary).toBe("Accepted, but check the spelling: salamt should be salamat.");
  });

  it("falls back to the answer when nothing more specific is known, with no pattern or example", () => {
    const e = explain(
      "select_translation",
      { prompt: "tubig", promptLang: "tl", options: ["water", "rice"], answerIndex: 0 },
      { choice: 1 },
      [],
    );
    expect(e.summary).toBe("You picked rice; the answer is water.");
    expect(e.details).toEqual([]);
    expect(e).toMatchObject({ patterns: [], example: null });
  });

  it("never lists more than MAX_DETAILS points, and never repeats the summary", () => {
    const e = explain(
      "word_bank",
      { ...wordBank, answer: ["Kumain", "ako", "ng", "malaking", "isda", "kahapon"] },
      {
        tokens: ["sa", "ang"],
      },
    );
    expect(e.details.length).toBeLessThanOrEqual(MAX_DETAILS);
    expect(e.details).not.toContain(e.summary);
  });

  it("adds course meanings and lists several missing words in one line", () => {
    const glossary = [
      { tl: "oo", en: "yes" },
      { tl: "gutom", en: "hungry" },
      { tl: "ako", en: "I" },
      { tl: "ingat", en: "take care" },
    ];
    const ex = parseExercise("word_bank", {
      prompt: "Yes, I'm hungry.",
      promptLang: "en",
      answer: ["oo", "gutom", "ako"],
      distractors: ["ingat"],
    });
    const answer = { tokens: ["ingat"] };
    const e = assembleExplanation(gatherFacts(ex, answer, gradeAnswer(ex, answer), { glossary }));
    expect(e.summary).toBe("You left out oo (yes), gutom (hungry) and ako (I).");
    expect(e.details).toEqual(["ingat (take care) isn't in the answer."]);

    const pick = parseExercise("select_translation", {
      prompt: "Kumusta?",
      promptLang: "tl",
      options: ["how are you", "take care"],
      answerIndex: 0,
    });
    const picked = assembleExplanation(
      gatherFacts(pick, { choice: 1 }, gradeAnswer(pick, { choice: 1 }), { glossary }),
    );
    expect(picked.details).toEqual(["take care is ingat in Tagalog."]);
  });

  it("glosses a right Tagalog answer word by word", () => {
    const glossary = [
      { tl: "oo", en: "yes" },
      { tl: "gutom", en: "hungry" },
    ];
    const ex = parseExercise("word_bank", {
      prompt: "Yes, I'm hungry.",
      promptLang: "en",
      answer: ["oo", "gutom", "ako"],
      distractors: [],
    });
    const answer = { tokens: ["oo", "gutom", "ako"] };
    const e = assembleExplanation(gatherFacts(ex, answer, gradeAnswer(ex, answer), { glossary }));
    expect(e.details).toEqual(["Word by word: oo (yes), gutom (hungry), ako."]);
  });

  it("names a swap between two real words with their meanings, not as a misspelling", () => {
    const glossary = [
      { tl: "siya", en: "he / she" },
      { tl: "sila", en: "they" },
    ];
    const explainText = (answers: string[], text: string) => {
      const ex = parseExercise("type_translation", { prompt: "They (ate).", promptLang: "en", answers });
      return assembleExplanation(gatherFacts(ex, { text }, gradeAnswer(ex, { text }), { glossary }));
    };
    expect(explainText(["Sila"], "Siya").summary).toBe("You wrote siya (he / she) where the answer has sila (they).");
    // In a long answer one letter used to pass as a typo; with the course's words grading rejects it
    // and the explanation agrees, as the server's two grading paths both supply them.
    const isWord = knownWordCheck(glossary, []);
    const ex = parseExercise("type_translation", {
      prompt: "They ate.",
      promptLang: "en",
      answers: ["Kumain sila"],
    });
    const answer = { text: "Kumain siya" };
    const grade = gradeAnswer(ex, answer, { isWord });
    expect(grade.correct).toBe(false);
    const wrong = assembleExplanation(gatherFacts(ex, answer, grade, { glossary }));
    expect(wrong.verdict).toBe("wrong");
    expect(wrong.summary).toBe("You wrote siya (he / she) where the answer has sila (they).");
  });

  it("explains nang against na with both glosses, not as a linker", () => {
    const ex = parseExercise("type_translation", {
      prompt: "He ran fast.",
      promptLang: "en",
      answers: ["Tumakbo siya nang mabilis"],
    });
    const answer = { text: "Tumakbo siya na mabilis" };
    const e = assembleExplanation(gatherFacts(ex, answer, gradeAnswer(ex, answer), {}));
    expect(e.summary).toBe("You wrote na where the answer has nang.");
    expect(e.details[1]).toMatch(/^nang /);
  });

  it("spots a missing or extra linker on a describing word", () => {
    const tb = { prompt: "a beautiful woman", promptLang: "en", answers: ["magandang babae"] };
    expect(explain("type_translation", tb, { text: "maganda babae" }, []).summary).toBe(
      "Add the linker: maganda becomes magandang to join the next word.",
    );
    const plain = { prompt: "beautiful", promptLang: "en", answers: ["maganda"] };
    expect(explain("type_translation", plain, { text: "magandang" }, []).summary).toBe(
      "No linker here: write maganda, not magandang.",
    );
  });

  it("explains a skipped speaking exercise without inventing a mistake", () => {
    const e = explain("speak", { text: "Salamat po.", translation: "Thank you." }, { skipped: true }, []);
    expect(e.summary).toBe("You skipped this one, so there is nothing to correct. It says: Salamat po.");
    expect(e.details).toEqual([]);
  });
});
