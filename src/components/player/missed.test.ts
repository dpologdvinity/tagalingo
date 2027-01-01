import { describe, expect, it } from "vitest";
import type { ClientExercise } from "@/lib/content/client-view";
import { answerLangOf, promptOf } from "./missed";

describe("promptOf", () => {
  it("names what each exercise asked, in the language it was asked in", () => {
    const cases: [ClientExercise, ReturnType<typeof promptOf>][] = [
      [
        { id: "1", type: "select_translation", prompt: "water", promptLang: "en", options: [] },
        { text: "water", lang: "en" },
      ],
      [
        { id: "2", type: "type_translation", prompt: "tubig", promptLang: "tl" },
        { text: "tubig", lang: "tl" },
      ],
      [
        { id: "3", type: "word_bank", prompt: "I eat.", promptLang: "en", tiles: [] },
        { text: "I eat.", lang: "en" },
      ],
      [
        { id: "4", type: "fill_blank", sentence: "___ ako.", translation: "I ate.", options: [] },
        { text: "I ate.", lang: "en" },
      ],
      [
        { id: "5", type: "listen_select", audio: "salamat", options: [] },
        { text: "salamat", lang: "tl" },
      ],
      [
        { id: "6", type: "speak", text: "Salamat po.", translation: "Thank you." },
        { text: "Salamat po.", lang: "tl" },
      ],
      [
        {
          id: "7",
          type: "dialogue",
          lines: [
            { speaker: "A", tl: "Kumusta?", en: "How are you?" },
            { speaker: "B", tl: "Mabuti.", en: "Fine." },
          ],
          options: [],
        },
        { text: "Mabuti.", lang: "tl" },
      ],
      [
        {
          id: "8",
          type: "conjugate",
          sentence: "___ ako.",
          translation: "I ate.",
          root: "kain",
          affix: "um",
          form: "completed",
        },
        { text: "I ate.", lang: "en" },
      ],
      [
        { id: "9", type: "find_root", word: "kumain", mode: "type" },
        { text: "kumain", lang: "tl" },
      ],
      [
        {
          id: "10",
          type: "transform",
          source: "Kumain ako.",
          sourceEn: "I ate.",
          instruction: "Make it future",
          mode: "type",
        },
        { text: "Kumain ako.", lang: "tl" },
      ],
      [
        { id: "11", type: "paradigm", root: "kain", affix: "um", en: "eat", cells: [], tiles: [] },
        { text: "kain (eat)", lang: "tl" },
      ],
      [
        { id: "12", type: "match_pairs", pairs: [] },
        { text: "Match the pairs", lang: "en" },
      ],
    ];
    for (const [exercise, prompt] of cases) expect(promptOf(exercise)).toEqual(prompt);
  });
});

describe("answerLangOf", () => {
  it("is English when the learner translated from Tagalog or picked a meaning, Tagalog otherwise", () => {
    const exercises: ClientExercise[] = [
      { id: "1", type: "type_translation", prompt: "tubig", promptLang: "tl" },
      { id: "2", type: "word_bank", prompt: "I eat.", promptLang: "en", tiles: [] },
      { id: "3", type: "listen_select", audio: "salamat", options: [] },
      { id: "4", type: "fill_blank", sentence: "___ ako.", translation: "I ate.", options: [] },
    ];
    expect(exercises.map(answerLangOf)).toEqual(["en", "tl", "en", "tl"]);
  });
});
