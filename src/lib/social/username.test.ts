import { describe, expect, it } from "vitest";
import { RESERVED_USERNAMES, normalizeUsername, suggestUsername, validateUsername } from "./username";

describe("normalizeUsername", () => {
  it("trims, drops a leading @ and lowercases", () => {
    expect(normalizeUsername("  @Maria_K ")).toBe("maria_k");
  });
});

describe("validateUsername", () => {
  it("accepts 3 to 20 letters, digits and underscores, in canonical lowercase", () => {
    expect(validateUsername("Maria_K9")).toEqual({ ok: true, username: "maria_k9" });
    expect(validateUsername("abc")).toEqual({ ok: true, username: "abc" });
    expect(validateUsername("a".repeat(20))).toEqual({ ok: true, username: "a".repeat(20) });
  });

  it("rejects the wrong length", () => {
    expect(validateUsername("ab")).toMatchObject({ ok: false });
    expect(validateUsername("a".repeat(21))).toMatchObject({ ok: false });
    expect(validateUsername("")).toMatchObject({ ok: false });
  });

  it("rejects characters outside a-z, 0-9 and _", () => {
    for (const bad of ["maria k", "maria-k", "maría", "maria.k", "maria!", "ma/ria"])
      expect(validateUsername(bad), bad).toMatchObject({ ok: false });
  });

  it("rejects reserved words in any case", () => {
    expect(validateUsername("Admin")).toMatchObject({ ok: false });
    expect(validateUsername("studio")).toMatchObject({ ok: false });
    for (const r of RESERVED_USERNAMES) expect(r === r.toLowerCase()).toBe(true);
  });

  it("rejects abusive handles", () => {
    expect(validateUsername("big_fuck_you")).toMatchObject({ ok: false });
    expect(validateUsername("gago")).toMatchObject({ ok: false });
  });

  it("does not reject innocent words that merely contain a short blocked one", () => {
    expect(validateUsername("assistant")).toEqual({ ok: true, username: "assistant" });
    expect(validateUsername("scunthorpe")).toEqual({ ok: true, username: "scunthorpe" });
  });
});

describe("suggestUsername", () => {
  it("builds a valid handle from the letters of a name plus a number", () => {
    expect(suggestUsername("Maria Clara", 1234)).toBe("mariaclara1234");
    expect(validateUsername(suggestUsername("José Rizal", 4821))).toMatchObject({ ok: true });
  });

  it("caps the name part so the handle stays within 20 characters", () => {
    const handle = suggestUsername("A".repeat(40), 999999);
    expect(handle.length).toBeLessThanOrEqual(20);
    expect(validateUsername(handle)).toMatchObject({ ok: true });
  });

  it("falls back to 'learner' for names with no usable letters or an abusive name", () => {
    expect(suggestUsername("???", 1234)).toBe("learner1234");
    expect(suggestUsername("Putangina", 1234)).toBe("learner1234");
  });

  it("always makes a handle that passes validation, whatever the name and suffix", () => {
    const names = [
      "Josh",
      "Naz",
      "Ash",
      "Nazir Ahmed",
      "Kshitij",
      "Mishita",
      "Trish Ito",
      "Stan Gina",
      "Maria Clara",
      "Jose Rizal",
    ];
    for (const name of names)
      for (let suffix = 1000; suffix <= 9999; suffix++)
        if (!validateUsername(suggestUsername(name, suffix)).ok) throw new Error(`${name} ${suffix}`);
  });

  it("never lands on a reserved word, because it always ends in digits", () => {
    for (const r of RESERVED_USERNAMES) expect(RESERVED_USERNAMES.has(suggestUsername(r, 1000))).toBe(false);
  });
});
