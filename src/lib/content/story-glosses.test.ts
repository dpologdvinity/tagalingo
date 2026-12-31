import { describe, expect, it } from "vitest";
import type { VerbTableData } from "@/lib/grammar/analyse";
import { glossFor, storyGlossary, type GlossSources } from "./story-glosses";

const kain: VerbTableData = {
  root: "kain",
  affix: "um",
  en: "eat",
  forms: { infinitive: ["kumain"], completed: ["kumain"], incompleted: ["kumakain"], contemplated: ["kakain"] },
};
const sources: GlossSources = {
  words: [
    { tl: "salamat", en: "thank you" },
    { tl: "dalawa", en: "two" },
    { tl: "magandang umaga", en: "good morning" },
    { tl: "kain", en: "eat" },
  ],
  tables: [kain],
};

describe("glossFor", () => {
  it("glosses a course word with its English", () => {
    expect(glossFor("Salamat", sources)).toBe("thank you");
  });

  it("glosses the small function words with a short meaning", () => {
    expect(glossFor("po", sources)).toBe("polite word for elders and strangers");
    expect(glossFor("ko", sources)).toBe("my; by me");
  });

  it("glosses a verb form from its table", () => {
    expect(glossFor("kakain", sources)).toBe("future of kain (eat)");
    expect(glossFor("kumain", sources)).toBe("infinitive or past of kain (eat)");
  });

  it("glosses a word carrying the linker", () => {
    expect(glossFor("dalawang", sources)).toBe("two (with the linker -ng)");
  });

  it("glosses a word of a course phrase by the phrase", () => {
    expect(glossFor("Magandang", sources)).toBe("part of “magandang umaga” (good morning)");
  });

  it("glosses taga- as from, with the place or question after it", () => {
    expect(glossFor("Taga-saan", { ...sources, words: [...sources.words, { tl: "saan", en: "where" }] })).toBe(
      "from where",
    );
    expect(glossFor("taga-Maynila", sources)).toBe("from Maynila");
  });

  it("has nothing for a name or a word the course doesn't teach", () => {
    expect(glossFor("Ana", sources)).toBeNull();
    expect(glossFor("kompyuter", sources)).toBeNull();
  });
});

describe("storyGlossary", () => {
  it("maps each distinct word of the texts, by its normalised form, to a gloss", () => {
    expect(storyGlossary(["Salamat po, Ana!", "salamat"], sources)).toEqual({
      salamat: "thank you",
      po: "polite word for elders and strangers",
    });
  });
});
