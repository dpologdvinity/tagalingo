import { describe, expect, it } from "vitest";
import {
  GEM_RULES,
  STREAK_MILESTONES,
  lessonGemCredits,
  lessonKey,
  milestoneCredits,
  milestoneKey,
  perfectKey,
  purchaseKey,
  questKey,
} from "./gems";

const none = new Set<string>();
const DAY = "2026-12-08";

describe("gem constants", () => {
  it("pins the economy constants", () => {
    expect(GEM_RULES).toEqual({ lesson: 5, perfect: 3, lessonDailyCap: 40 });
    expect(STREAK_MILESTONES).toEqual([
      { days: 7, gems: 20 },
      { days: 30, gems: 75 },
      { days: 100, gems: 200 },
      { days: 365, gems: 500 },
    ]);
  });

  it("the key builders produce the spec's formats", () => {
    expect(lessonKey("l1", DAY)).toBe("lesson:l1:2026-12-08");
    expect(perfectKey("l1", DAY)).toBe("perfect:l1:2026-12-08");
    expect(questKey(DAY, "earn_xp_15")).toBe("quest:2026-12-08:earn_xp_15");
    expect(milestoneKey(7)).toBe("streak:7");
    expect(purchaseKey("req-1")).toBe("purchase:req-1");
  });
});

describe("lessonGemCredits", () => {
  it("a first completion pays the lesson credit", () => {
    const r = lessonGemCredits({ lessonId: "l1", day: DAY, mistakes: 2, paidKeys: none, earnedToday: 0 });
    expect(r).toEqual({
      credits: [
        { reason: "LESSON", sourceKey: lessonKey("l1", DAY), amount: GEM_RULES.lesson, label: "Lesson complete" },
      ],
      capped: false,
      repeat: false,
    });
  });

  it("a perfect run adds the perfect credit", () => {
    const r = lessonGemCredits({ lessonId: "l1", day: DAY, mistakes: 0, paidKeys: none, earnedToday: 0 });
    expect(r.credits.map((c) => [c.reason, c.amount, c.label])).toEqual([
      ["LESSON", GEM_RULES.lesson, "Lesson complete"],
      ["PERFECT_LESSON", GEM_RULES.perfect, "Perfect lesson"],
    ]);
  });

  it("a repeat today pays no lesson credit and flags repeat", () => {
    const r = lessonGemCredits({
      lessonId: "l1",
      day: DAY,
      mistakes: 1,
      paidKeys: new Set([lessonKey("l1", DAY)]),
      earnedToday: GEM_RULES.lesson,
    });
    expect(r).toEqual({ credits: [], capped: false, repeat: true });
  });

  it("a perfect replay pays the perfect credit once", () => {
    const r = lessonGemCredits({
      lessonId: "l1",
      day: DAY,
      mistakes: 0,
      paidKeys: new Set([lessonKey("l1", DAY)]),
      earnedToday: GEM_RULES.lesson,
    });
    expect(r.repeat).toBe(true);
    expect(r.credits.map((c) => c.reason)).toEqual(["PERFECT_LESSON"]);
    const again = lessonGemCredits({
      lessonId: "l1",
      day: DAY,
      mistakes: 0,
      paidKeys: new Set([lessonKey("l1", DAY), perfectKey("l1", DAY)]),
      earnedToday: GEM_RULES.lesson + GEM_RULES.perfect,
    });
    expect(again.credits).toEqual([]);
  });

  it("the daily cap trims the last credit", () => {
    const r = lessonGemCredits({
      lessonId: "l1",
      day: DAY,
      mistakes: 0,
      paidKeys: none,
      earnedToday: GEM_RULES.lessonDailyCap - GEM_RULES.lesson + 1,
    });
    // 4 gems of room: the lesson credit of 5 is trimmed to 4 and the perfect credit is dropped.
    expect(r.credits.map((c) => c.amount)).toEqual([4]);
    expect(r.capped).toBe(true);
    const r2 = lessonGemCredits({
      lessonId: "l1",
      day: DAY,
      mistakes: 0,
      paidKeys: none,
      earnedToday: GEM_RULES.lessonDailyCap - GEM_RULES.lesson - 2,
    });
    // 7 gems of room: lesson 5 in full, perfect trimmed from 3 to 2.
    expect(r2.credits.map((c) => c.amount)).toEqual([GEM_RULES.lesson, 2]);
    expect(r2.capped).toBe(true);
  });

  it("at the cap nothing is paid", () => {
    const r = lessonGemCredits({
      lessonId: "l1",
      day: DAY,
      mistakes: 0,
      paidKeys: none,
      earnedToday: GEM_RULES.lessonDailyCap,
    });
    expect(r.credits).toEqual([]);
    expect(r.capped).toBe(true);
  });
});

describe("milestoneCredits", () => {
  it("milestones pay at and above their threshold", () => {
    expect(milestoneCredits({ streak: 7, paidKeys: none }).map((c) => c.sourceKey)).toEqual(["streak:7"]);
    const forty = milestoneCredits({ streak: 40, paidKeys: none });
    expect(forty.map((c) => c.sourceKey)).toEqual(["streak:7", "streak:30"]);
    expect(forty.map((c) => c.amount)).toEqual([20, 75]);
    expect(forty[0]).toMatchObject({ reason: "STREAK_MILESTONE", label: "7-day streak milestone" });
    expect(milestoneCredits({ streak: 6, paidKeys: none })).toEqual([]);
  });

  it("paid milestones are not paid again", () => {
    const r = milestoneCredits({ streak: 40, paidKeys: new Set([milestoneKey(7)]) });
    expect(r.map((c) => c.sourceKey)).toEqual(["streak:30"]);
  });
});
