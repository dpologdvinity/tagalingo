import { describe, expect, it } from "vitest";
import { containsBlocked } from "./blocklist";

describe("containsBlocked", () => {
  it("catches strong terms anywhere, through separators, case and look-alike digits", () => {
    for (const text of ["FUCK", "xxfuckxx", "f u c k", "f.u.c.k", "sh1t", "P0ut4ngina", "Tang-ina", "n1gga"])
      expect(containsBlocked(text), text).toBe(true);
  });

  it("catches short terms only as whole words", () => {
    expect(containsBlocked("Ikaw ay gago")).toBe(true);
    expect(containsBlocked("bobo")).toBe(true);
    expect(containsBlocked("Cassandra")).toBe(false);
    expect(containsBlocked("Dickens")).toBe(false);
    expect(containsBlocked("Bobby")).toBe(false);
  });

  it("does not block real names that contain a blocked string inside or across words", () => {
    for (const name of [
      "Nazir Ahmed",
      "Nazira",
      "Ignazio Rossi",
      "Kshitij Rao",
      "Ashita",
      "Mishita",
      "Josh Iturralde",
      "Trish Ito",
      "Stan Gina",
      "The Therapist",
      "Bu Ratan",
      "Tamodo",
      "Scunthorpe",
      "Hancock",
      "Cassandra Dickson",
    ])
      expect(containsBlocked(name), name).toBe(false);
  });

  it("does not block generated handles whose digits could be read as letters", () => {
    for (const handle of ["josh1745", "ash1700", "naz1999", "josh_17ab3c", "kshitij5317", "trish7777"])
      expect(containsBlocked(handle), handle).toBe(false);
  });

  it("catches leetspeak symbols between letters and at the start of a word", () => {
    for (const text of ["b!tch", "sh!t", "$h1t", "a$$hole", "pu+a", "xx_sh!thead"])
      expect(containsBlocked(text), text).toBe(true);
  });

  it("does not turn ordinary punctuation into letters", () => {
    for (const name of ["Maria!", "Hi! Ana", "@maria", "Kai+Lyn", "Wow!!", "Cassandra!"])
      expect(containsBlocked(name), name).toBe(false);
  });

  it("still catches look-alike spellings and compounds", () => {
    for (const text of ["sh1t", "bullshit", "shithead", "f_u_c_k", "xX_putangina_Xx", "gago123"])
      expect(containsBlocked(text), text).toBe(true);
  });

  it("lets ordinary Filipino and English names through", () => {
    for (const name of [
      "Maria Clara",
      "Juan dela Cruz",
      "Kaitlyn",
      "Pagasa",
      "Tita Cora",
      "Assistant",
      "Classic",
      "Analyst",
      "Tae Yang",
      "Maria Clara",
      "Jose Rizal",
      "Andres Bonifacio",
      "Gabriela Silang",
      "Lapu-Lapu",
      "Ma. Theresa Santos",
      "Mohammed Al-Rashid",
      "Nguyen Van An",
      "Anastasia",
    ])
      expect(containsBlocked(name), name).toBe(false);
  });
});
