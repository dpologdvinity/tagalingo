import { describe, expect, it } from "vitest";
import { parseExercise, type ExerciseType } from "@/lib/content/schema";
import {
  WORD_STRENGTH,
  exerciseMentions,
  learnedWords,
  testedText,
  sortWords,
  wordStanding,
  type WordAnswer,
  type WordRow,
} from "./words";

const NOW = new Date("2026-06-30T12:00:00Z");
const daysAgo = (d: number) => new Date(NOW.getTime() - d * 86_400_000);
const ans = (correct: boolean, d = 0): WordAnswer => ({ correct, answeredAt: daysAgo(d) });

describe("wordStanding", () => {
  it("is new with no answers", () => {
    expect(wordStanding([], NOW)).toEqual({ label: "new", strength: WORD_STRENGTH.initial, attempts: 0 });
  });

  it("calls a first wrong answer weak and a first right answer good, not yet strong", () => {
    expect(wordStanding([ans(false)], NOW).label).toBe("weak");
    expect(wordStanding([ans(true)], NOW).label).toBe("good");
  });

  it("needs several right answers to be strong", () => {
    const right = (n: number) => Array.from({ length: n }, (_, i) => ans(true, n - i));
    expect(wordStanding(right(2), NOW).label).toBe("good");
    expect(wordStanding(right(6), NOW).label).toBe("strong");
  });

  it("folds answers in time order whatever order they arrive in", () => {
    const a = [ans(false, 5), ans(true, 1)];
    expect(wordStanding([...a].reverse(), NOW)).toEqual(wordStanding(a, NOW));
  });

  it("weights recent mistakes: wrong after rights reads weaker than rights after wrong", () => {
    const wrongLast = wordStanding([ans(true, 3), ans(true, 2), ans(false, 1)], NOW).strength;
    const wrongFirst = wordStanding([ans(false, 3), ans(true, 2), ans(true, 1)], NOW).strength;
    expect(wrongLast).toBeLessThan(wrongFirst);
  });

  it("decays with time since the last answer, so an old strong word drifts to good then weak", () => {
    const right = Array.from({ length: 8 }, (_, i) => ans(true, 120 - i));
    expect(wordStanding(right, daysAgo(112)).label).toBe("strong");
    expect(wordStanding(right, NOW).label).not.toBe("strong");
    expect(wordStanding(right, new Date(NOW.getTime() + 365 * 86_400_000)).label).toBe("weak");
  });

  it("ignores answers from the future", () => {
    expect(wordStanding([ans(true, -3)], NOW).attempts).toBe(0);
  });
});

describe("exerciseMentions", () => {
  it("matches whole words and phrases, ignoring case, accents and punctuation", () => {
    const strings = ["Salamat, Ana!", "Hindi"];
    expect(exerciseMentions("salamat", strings)).toBe(true);
    expect(exerciseMentions("hindi", strings)).toBe(true);
    expect(exerciseMentions("sala", strings)).toBe(false);
    expect(exerciseMentions("salamat ana", ["Salamat, Ana"])).toBe(true);
    expect(exerciseMentions("", strings)).toBe(false);
  });

  it("does not match a phrase across two separate strings", () => {
    expect(exerciseMentions("salamat hindi", ["salamat", "hindi"])).toBe(false);
  });
});

describe("testedText: only the Tagalog being tested, never distractors or English", () => {
  const t = (type: ExerciseType, payload: unknown) => testedText(parseExercise(type, payload));

  it("select_translation: the Tagalog prompt, or the correct Tagalog option", () => {
    expect(
      t("select_translation", { prompt: "kumusta", promptLang: "tl", options: ["bye", "how are you"], answerIndex: 1 }),
    ).toEqual(["kumusta"]);
    expect(
      t("select_translation", { prompt: "thank you", promptLang: "en", options: ["hindi", "salamat"], answerIndex: 1 }),
    ).toEqual(["salamat"]);
  });

  it("type_translation: the Tagalog prompt, or the accepted answers", () => {
    expect(t("type_translation", { prompt: "hindi", promptLang: "tl", answers: ["no"] })).toEqual(["hindi"]);
    expect(t("type_translation", { prompt: "no", promptLang: "en", answers: ["hindi", "ayaw"] })).toEqual([
      "hindi",
      "ayaw",
    ]);
  });

  it("word_bank: never the distractor tiles", () => {
    expect(
      t("word_bank", {
        prompt: "Yes, I'm hungry.",
        promptLang: "en",
        answer: ["oo", "gutom", "ako"],
        distractors: ["kanan"],
      }),
    ).toEqual(["oo gutom ako"]);
    expect(
      t("word_bank", {
        prompt: "oo gutom ako",
        promptLang: "tl",
        answer: ["yes", "hungry"],
        alternates: [["hungry", "yes"]],
        distractors: ["kanan"],
      }),
    ).toEqual(["oo gutom ako"]);
  });

  it("match_pairs: the Tagalog side", () => {
    expect(
      t("match_pairs", {
        pairs: [
          { tl: "kumusta", en: "how are you" },
          { tl: "oo", en: "yes" },
          { tl: "ate", en: "older sister" },
        ],
      }),
    ).toEqual(["kumusta", "oo", "ate"]);
  });

  it("fill_blank: the sentence with the right option filled in, not the wrong options", () => {
    expect(
      t("fill_blank", {
        sentence: "___, Ana.",
        translation: "Thank you, Ana.",
        options: ["Hindi", "Salamat"],
        answerIndex: 1,
      }),
    ).toEqual(["Salamat, Ana."]);
  });

  it("listen_select: the audio text, not the English options", () => {
    expect(t("listen_select", { audio: "oo", options: ["no", "yes"], answerIndex: 1 })).toEqual(["oo"]);
  });

  it("speak: the sentence to say", () => {
    expect(testedText({ type: "speak", payload: { text: "Salamat po", translation: "Thank you" } })).toEqual([
      "Salamat po",
    ]);
  });

  it("dialogue: the Tagalog lines and the correct reply", () => {
    expect(
      t("dialogue", {
        lines: [{ speaker: "A", tl: "Kumusta?", en: "How are you?" }],
        options: ["Paalam", "Mabuti"],
        answerIndex: 1,
        replyEn: "Good",
      }),
    ).toEqual(["Kumusta?", "Mabuti"]);
  });

  it("transform: the source and the accepted answers, not the distractors", () => {
    expect(
      t("transform", {
        source: "Kumain ako",
        sourceEn: "I ate",
        instruction: "Make it future",
        mode: "build",
        answers: [["kakain", "ako"]],
        distractors: ["bumili"],
      }),
    ).toEqual(["Kumain ako", "kakain ako"]);
  });

  it("paradigm: the root and its cell values, not the distractors", () => {
    expect(
      t("paradigm", {
        root: "kain",
        affix: "um",
        en: "eat",
        cells: [
          { form: "infinitive", value: "kumain", hidden: false },
          { form: "completed", value: "kumain", hidden: true },
        ],
        distractors: ["bumili"],
      }),
    ).toEqual(["kain", "kumain", "kumain"]);
  });

  it("conjugate and find_root: the root and the Tagalog sentence or word", () => {
    expect(
      t("conjugate", {
        sentence: "___ ako ng kanin.",
        translation: "I ate rice.",
        root: "kain",
        affix: "um",
        form: "completed",
        answers: ["kumain"],
      }),
    ).toEqual(["kumain ako ng kanin.", "kain"]);
    expect(t("find_root", { word: "kumain", mode: "type", root: "kain", hint: "um verb" })).toEqual(["kumain", "kain"]);
  });

  it("credits a word only from the tested text: a distractor, or an English 'ate', earns nothing", () => {
    const bank = t("word_bank", {
      prompt: "I ate rice.",
      promptLang: "en",
      answer: ["kumain", "ako"],
      distractors: ["ate"],
    });
    expect(exerciseMentions("ate", bank)).toBe(false);
    expect(exerciseMentions("kumain", bank)).toBe(true);
    const pick = t("select_translation", {
      prompt: "I ate",
      promptLang: "en",
      options: ["kanan", "kumain"],
      answerIndex: 1,
    });
    expect(exerciseMentions("kanan", pick)).toBe(false);
  });
});

describe("learnedWords", () => {
  const word = (tagalog: string, skillId: string, lessonOrder: number | null) => ({ tagalog, skillId, lessonOrder });
  const done = (skillId: string, order: number, day: number) => ({ skillId, order, firstCompletedAt: daysAgo(day) });
  const words = [word("a", "s1", 1), word("b", "s1", 2), word("c", "s2", 1), word("untaught", "s1", null)];

  it("learns a word when the lesson that introduces it is finished, dated by that lesson", () => {
    const got = learnedWords(words, [done("s1", 1, 9), done("s2", 1, 4)]);
    expect(got.map((w) => [w.tagalog, w.learnedAt])).toEqual([
      ["a", daysAgo(9)],
      ["c", daysAgo(4)],
    ]);
  });

  it("does not learn later lessons' words, words in no lesson, or another skill's lesson with the same order", () => {
    expect(learnedWords(words, [done("s1", 1, 1)]).map((w) => w.tagalog)).toEqual(["a"]);
    expect(learnedWords(words, [done("s3", 1, 1)])).toEqual([]);
  });
});

describe("sortWords", () => {
  const row = (tagalog: string, label: WordRow["label"], strength: number, learnedAt: number): WordRow => ({
    tagalog,
    label,
    strength,
    learnedAt: daysAgo(learnedAt),
  });
  const rows = [
    row("b", "strong", 0.9, 5),
    row("c", "new", 0.4, 1),
    row("a", "weak", 0.2, 9),
    row("d", "good", 0.6, 3),
  ];

  it("weakest first puts weak, then new, then good, then strong", () => {
    expect(sortWords(rows, "weakest").map((r) => r.tagalog)).toEqual(["a", "c", "d", "b"]);
  });
  it("A to Z", () => {
    expect(sortWords(rows, "az").map((r) => r.tagalog)).toEqual(["a", "b", "c", "d"]);
  });
  it("recent puts the latest-learned first", () => {
    expect(sortWords(rows, "recent").map((r) => r.tagalog)).toEqual(["c", "d", "b", "a"]);
  });
});
