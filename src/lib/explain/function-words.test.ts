import { describe, expect, it } from "vitest";
import { glossOf, linkerChange } from "./function-words";

describe("glossOf", () => {
  it("explains Tagalog markers, linkers and particles, ignoring case", () => {
    expect(glossOf("ang")).toMatch(/^ang marks the topic/);
    expect(glossOf("NG")).toMatch(/^ng marks/);
    expect(glossOf("sa")).toMatch(/^sa marks a place/);
    expect(glossOf("kay")).toMatch(/^kay is sa for a person's name/);
    expect(glossOf("mga")).toMatch(/plural/);
  });

  it("returns null for content words", () => {
    expect(glossOf("isda")).toBeNull();
    expect(glossOf("")).toBeNull();
  });
});

describe("linkerChange", () => {
  it("spots a missing or extra -ng / -g linker on the same word", () => {
    expect(linkerChange("maganda", "magandang")).toBe("missing");
    expect(linkerChange("bayan", "bayang")).toBe("missing");
    expect(linkerChange("magandang", "maganda")).toBe("extra");
  });

  it("ignores words that differ in other ways", () => {
    expect(linkerChange("maganda", "maganda")).toBeNull();
    expect(linkerChange("aso", "asong")).toBe("missing");
    expect(linkerChange("isda", "isdan")).toBeNull();
    expect(linkerChange("pusa", "pusag")).toBeNull();
  });
});
