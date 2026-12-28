import { describe, expect, it } from "vitest";
import { parseTheme, themeAttribute } from "./theme";

describe("parseTheme", () => {
  it("accepts the three themes", () => {
    expect(parseTheme("system")).toBe("system");
    expect(parseTheme("light")).toBe("light");
    expect(parseTheme("dark")).toBe("dark");
  });

  it("falls back to system for anything else", () => {
    for (const bad of ["", "Dark", "blue", null, undefined, 3, {}]) expect(parseTheme(bad)).toBe("system");
  });
});

describe("themeAttribute", () => {
  it("is only set for an explicit choice", () => {
    expect(themeAttribute("system")).toBeUndefined();
    expect(themeAttribute("light")).toBe("light");
    expect(themeAttribute("dark")).toBe("dark");
  });
});
