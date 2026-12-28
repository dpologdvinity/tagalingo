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
    ])
      expect(containsBlocked(name), name).toBe(false);
  });
});
