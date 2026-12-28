import { describe, expect, it } from "vitest";
import { closestAnswer, diffTokens, slipDistance, typoBudget } from "./diff";

describe("slipDistance", () => {
  it("counts insertions, deletions, substitutions and swapped neighbours as one edit each", () => {
    expect(slipDistance("isda", "isda")).toBe(0);
    expect(slipDistance("isad", "isda")).toBe(1);
    expect(slipDistance("isa", "isda")).toBe(1);
    expect(slipDistance("kitten", "sitting")).toBe(3);
  });
});

describe("closestAnswer", () => {
  it("picks the accepted answer nearest the learner's, by edit distance after normalisation", () => {
    const accepted = ["Kumain ako ng isda.", "Kumain ako ng manok."];
    expect(closestAnswer("kumain ako ng manok", accepted)).toBe("Kumain ako ng manok.");
    expect(closestAnswer("KUMAIN AKO NG ISDA!", accepted)).toBe("Kumain ako ng isda.");
  });

  it("keeps the first accepted answer on a tie or an empty answer", () => {
    expect(closestAnswer("", ["Salamat po.", "Salamat."])).toBe("Salamat po.");
  });

  it("throws on an empty accepted list, which the schemas never allow", () => {
    expect(() => closestAnswer("x", [])).toThrow();
  });
});

describe("typoBudget", () => {
  it("allows no slip in short words, one from four letters and two from seven", () => {
    expect(typoBudget("ang")).toBe(0);
    expect(typoBudget("isda")).toBe(1);
    expect(typoBudget("salamat")).toBe(2);
  });
});

describe("diffTokens", () => {
  it("reports nothing for the same words, ignoring case, accents and punctuation", () => {
    expect(diffTokens("Salamat pô!", "salamat po")).toEqual({ missing: [], extra: [], moved: [], swapped: [] });
  });

  it("finds a missing marker and an extra word", () => {
    expect(diffTokens("Kumain ako isda", "Kumain ako ng isda")).toMatchObject({ missing: ["ng"], extra: [] });
    expect(diffTokens("Kumain ako ng ng isda", "Kumain ako ng isda")).toMatchObject({ missing: [], extra: ["ng"] });
  });

  it("finds words that are right but in the wrong place", () => {
    const diff = diffTokens("ako kumain ng isda", "kumain ako ng isda");
    expect(diff.moved).toEqual(["ako"]);
    expect(diff).toMatchObject({ missing: [], extra: [], swapped: [] });
  });

  it("pairs a misspelt word with the word it should be", () => {
    expect(diffTokens("kumain ako ng isad", "kumain ako ng isda")).toEqual({
      missing: [],
      extra: [],
      moved: [],
      swapped: [{ given: "isad", expected: "isda", kind: "typo" }],
    });
  });

  it("treats a one-for-one swap in the same slot as a different word", () => {
    expect(diffTokens("kumain ako ng manok", "kumain ako ng isda").swapped).toEqual([
      { given: "manok", expected: "isda", kind: "word" },
    ]);
  });

  it("pairs related words (another form of the same verb) before typos, via the predicate", () => {
    const related = (g: string, e: string) => g === "kumakain" && e === "kumain";
    expect(diffTokens("kumakain ako", "kumain ako", { related }).swapped).toEqual([
      { given: "kumakain", expected: "kumain", kind: "related" },
    ]);
    // Without the predicate it is two letters off a six-letter word: too far for a typo, so just another word.
    expect(diffTokens("kumakain ako", "kumain ako").swapped).toEqual([
      { given: "kumakain", expected: "kumain", kind: "word" },
    ]);
  });

  it("does not call a slip between two real words a typo (siya/sila, bahay/buhay)", () => {
    const isWord = (w: string) => ["siya", "sila", "bahay", "buhay"].includes(w);
    expect(diffTokens("kumain siya", "kumain sila", { isWord }).swapped).toEqual([
      { given: "siya", expected: "sila", kind: "word" },
    ]);
    expect(diffTokens("malaki ang bahay", "malaki ang buhay", { isWord }).swapped).toEqual([
      { given: "bahay", expected: "buhay", kind: "word" },
    ]);
    // An unknown word near a known one is still a misspelling.
    expect(diffTokens("kumain siia", "kumain siya", { isWord }).swapped).toEqual([
      { given: "siia", expected: "siya", kind: "typo" },
    ]);
  });

  it("does not call two different short words a typo", () => {
    expect(diffTokens("pumunta siya kay Maria", "pumunta siya sa Maria").swapped).toEqual([
      { given: "kay", expected: "sa", kind: "word" },
    ]);
  });

  it("leaves unpaired words as missing and extra when a gap holds several", () => {
    expect(diffTokens("kumain ako ng malaking manok", "kumain ako ng isda")).toEqual({
      missing: ["isda"],
      extra: ["malaking", "manok"],
      moved: [],
      swapped: [],
    });
    expect(diffTokens("gutom na gutom ako", "gutom ako")).toMatchObject({ extra: ["na", "gutom"], missing: [] });
  });
});
