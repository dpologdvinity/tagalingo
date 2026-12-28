import { describe, expect, it } from "vitest";
import { randomInt } from "./crypto-random";

describe("randomInt", () => {
  it("stays in [0, max) and reaches every value", () => {
    const seen = new Set<number>();
    for (let i = 0; i < 2000; i++) {
      const n = randomInt(5);
      expect(Number.isInteger(n) && n >= 0 && n < 5).toBe(true);
      seen.add(n);
    }
    expect(seen.size).toBe(5);
  });

  it("returns 0 for a range of one", () => {
    expect(randomInt(1)).toBe(0);
  });

  it("is roughly uniform", () => {
    const counts = [0, 0, 0];
    for (let i = 0; i < 6000; i++) counts[randomInt(3)]!++;
    for (const c of counts) expect(c).toBeGreaterThan(1700);
  });

  it("rejects an invalid range", () => {
    for (const bad of [0, -1, 1.5, Number.NaN, 2 ** 32 + 1]) expect(() => randomInt(bad)).toThrow(RangeError);
  });
});
