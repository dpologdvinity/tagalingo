import { describe, expect, it } from "vitest";
import { BOOST, boostActive, boostBonus, boostRemainingMs, extendBoost, questBoostKey } from "./boost";

const now = new Date("2026-12-29T10:00:00Z");
const at = (ms: number) => new Date(now.getTime() + ms);

describe("boost constants", () => {
  it("pins the tunable numbers so a change is deliberate", () => {
    expect(BOOST).toEqual({ price: 100, minutes: 15, questMinutes: 15, multiplier: 2 });
  });
});

describe("boostActive / boostRemainingMs", () => {
  it("is active only while the end is strictly in the future", () => {
    expect(boostActive(null, now)).toBe(false);
    expect(boostActive(at(-1), now)).toBe(false);
    expect(boostActive(now, now)).toBe(false);
    expect(boostActive(at(1), now)).toBe(true);
  });

  it("reports the time left, never negative", () => {
    expect(boostRemainingMs(at(90_000), now)).toBe(90_000);
    expect(boostRemainingMs(at(-5), now)).toBe(0);
    expect(boostRemainingMs(null, now)).toBe(0);
  });
});

describe("boostBonus", () => {
  it("doubles XP inside the window: the bonus equals the base", () => {
    expect(boostBonus(15, at(60_000), now)).toBe(15);
    expect(boostBonus(0, at(60_000), now)).toBe(0);
  });

  it("adds nothing once the window has ended or when there is none", () => {
    expect(boostBonus(15, at(-1), now)).toBe(0);
    expect(boostBonus(15, null, now)).toBe(0);
  });
});

describe("extendBoost", () => {
  it("starts from now when idle or lapsed", () => {
    expect(extendBoost(null, now, 15).getTime()).toBe(at(15 * 60_000).getTime());
    expect(extendBoost(at(-1000), now, 15).getTime()).toBe(at(15 * 60_000).getTime());
  });

  it("adds to the end of a running window so a free grant is never wasted", () => {
    expect(extendBoost(at(5 * 60_000), now, 15).getTime()).toBe(at(20 * 60_000).getTime());
  });
});

describe("questBoostKey", () => {
  it("is one per local day", () => {
    expect(questBoostKey("2026-12-29")).toBe("quests:2026-12-29");
  });
});
