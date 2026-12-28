import { describe, expect, it } from "vitest";
import type { VerbTableData } from "@/lib/grammar/analyse";
import { affixLabel, contrastVerbs, describeContrast, describeReading, readingsOf } from "./verbs";

const kainUm: VerbTableData = {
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
const kainIn: VerbTableData = {
  root: "kain",
  affix: "in",
  en: "eat (something)",
  forms: { infinitive: ["kainin"], completed: ["kinain"], incompleted: ["kinakain"], contemplated: ["kakainin"] },
};
const inom: VerbTableData = {
  root: "inom",
  affix: "um",
  en: "drink",
  forms: { infinitive: ["uminom"], completed: ["uminom"], incompleted: ["umiinom"], contemplated: ["iinom"] },
};
const TABLES = [kainUm, kainIn, inom];

describe("affixLabel", () => {
  it("writes infixes, prefixes, suffixes and circumfixes the way grammars do", () => {
    expect(affixLabel("um")).toBe("-um-");
    expect(affixLabel("mag")).toBe("mag-");
    expect(affixLabel("in")).toBe("-in");
    expect(affixLabel("an")).toBe("-an");
    expect(affixLabel("pa_in")).toBe("pa-…-in");
    expect(affixLabel("ma_obj")).toBe("ma- (object focus)");
  });
});

describe("contrastVerbs", () => {
  it("names an aspect difference between two forms of the same verb and affix", () => {
    expect(contrastVerbs("kumakain", "kakain", TABLES)).toEqual({
      root: "kain",
      en: "eat",
      given: { affix: "um", forms: ["incompleted"], canonical: "kumakain" },
      expected: { affix: "um", forms: ["contemplated"], canonical: "kakain" },
      differs: ["aspect"],
    });
  });

  it("names an affix difference, keeping the aspect when it is shared", () => {
    const c = contrastVerbs("kinain", "kumain", TABLES);
    expect(c?.differs).toEqual(["affix"]);
    expect(c?.given).toEqual({ affix: "in", forms: ["completed"], canonical: "kinain" });
    // kumain reads as both infinitive and past; the past matches the learner's, so that reading is kept.
    expect(c?.expected).toEqual({ affix: "um", forms: ["completed"], canonical: "kumain" });
  });

  it("names both when affix and aspect differ", () => {
    expect(contrastVerbs("kinakain", "kumain", TABLES)?.differs).toEqual(["affix", "aspect"]);
  });

  it("recognises the bare root", () => {
    expect(contrastVerbs("kain", "kakain", TABLES)).toMatchObject({ root: "kain", given: null, differs: ["root"] });
  });

  it("returns null for unrelated verbs, the same word, spelling variants and unknown words", () => {
    expect(contrastVerbs("uminom", "kumain", TABLES)).toBeNull();
    expect(contrastVerbs("Kumain", "kumain", TABLES)).toBeNull();
    expect(contrastVerbs("isda", "kumain", TABLES)).toBeNull();
    expect(contrastVerbs("kumain", "isda", TABLES)).toBeNull();
    expect(contrastVerbs("kakain", "kakain", [])).toBeNull();
  });
});

describe("readingsOf", () => {
  it("groups a word's readings by verb and affix", () => {
    expect(readingsOf("kumain", TABLES)).toEqual([
      { root: "kain", en: "eat", affix: "um", forms: ["infinitive", "completed"], canonical: "kumain" },
    ]);
  });
});

describe("describeContrast / describeReading", () => {
  it("say what the learner used and what the answer uses, in plain words", () => {
    expect(describeContrast(contrastVerbs("kumakain", "kakain", TABLES)!)).toBe(
      "kumakain is the present form of kain (eat, -um-); the answer needs the future, kakain.",
    );
    expect(describeContrast(contrastVerbs("kinain", "kumain", TABLES)!)).toBe(
      "kinain is the past of kain with -in; the answer uses -um-: kumain.",
    );
    expect(describeContrast(contrastVerbs("kinakain", "kumain", TABLES)!)).toBe(
      "kinakain is the present of kain with -in; the answer needs the infinitive / command and past with -um-: kumain.",
    );
    expect(describeContrast(contrastVerbs("kain", "kakain", TABLES)!)).toBe(
      "kain is the bare root; the answer needs the future with -um-: kakain.",
    );
    expect(describeReading(readingsOf("kumain", TABLES)[0])).toBe(
      "kumain is the infinitive / command and past form of kain (eat, -um-).",
    );
  });
});
