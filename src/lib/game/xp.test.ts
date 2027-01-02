import { describe, expect, it } from "vitest";
import { xpForLesson, xpForPractice, xpForStory } from "./xp";

describe("xpForLesson", () => {
  it("awards base + perfect + first-time bonuses", () => {
    expect(xpForLesson({ mistakes: 0, firstCompletion: true })).toEqual({
      total: 20,
      breakdown: [
        { label: "Lesson complete", amount: 10 },
        { label: "Perfect lesson", amount: 5 },
        { label: "First time", amount: 5 },
      ],
    });
  });

  it("awards only the base for a replay with mistakes", () => {
    expect(xpForLesson({ mistakes: 3, firstCompletion: false }).total).toBe(10);
  });
});

describe("xpForPractice", () => {
  it("awards 5 XP, plus 5 for a perfect run", () => {
    expect(xpForPractice({ mistakes: 0 }).total).toBe(10);
    expect(xpForPractice({ mistakes: 2 })).toEqual({
      total: 5,
      breakdown: [{ label: "Practice complete", amount: 5 }],
    });
  });
});

describe("xpForStory", () => {
  it("pays a first read what a first-time lesson pays", () => {
    for (const mistakes of [0, 2])
      expect(xpForStory({ mistakes, firstCompletion: true }).total).toBe(
        xpForLesson({ mistakes, firstCompletion: true }).total,
      );
    expect(xpForStory({ mistakes: 0, firstCompletion: true })).toEqual({
      total: 20,
      breakdown: [
        { label: "Story complete", amount: 10 },
        { label: "No mistakes", amount: 5 },
        { label: "First read", amount: 5 },
      ],
    });
    expect(xpForStory({ mistakes: 2, firstCompletion: true }).total).toBe(15);
  });

  it("pays a replay a flat practice amount, with no bonus for remembered answers", () => {
    expect(xpForStory({ mistakes: 0, firstCompletion: false })).toEqual({
      total: 5,
      breakdown: [{ label: "Story replay", amount: 5 }],
    });
    expect(xpForStory({ mistakes: 3, firstCompletion: false }).total).toBe(5);
  });
});
