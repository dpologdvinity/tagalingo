import { describe, expect, it } from "vitest";
import { celebrationFor, type CelebrationInput } from "./celebrations";

const plain: CelebrationInput = {
  kind: "LESSON",
  mistakes: 2,
  streakExtended: false,
  goalJustReached: false,
  achievements: [],
};

describe("celebrationFor", () => {
  it("gives an ordinary finish the fanfare and no confetti", () => {
    expect(celebrationFor(plain)).toEqual({ confetti: false, sounds: ["complete"] });
  });

  it("bursts confetti for a perfect lesson", () => {
    expect(celebrationFor({ ...plain, mistakes: 0 }).confetti).toBe(true);
  });

  it("does not call a mistake-free practice session perfect", () => {
    expect(celebrationFor({ ...plain, kind: "PRACTICE", mistakes: 0 }).confetti).toBe(false);
  });

  it("bursts confetti for a story read without a mistake", () => {
    expect(celebrationFor({ ...plain, kind: "STORY", mistakes: 0 }).confetti).toBe(true);
    expect(celebrationFor({ ...plain, kind: "STORY", mistakes: 1 }).confetti).toBe(false);
  });

  it("bursts confetti when the streak grew or the daily goal was reached", () => {
    expect(celebrationFor({ ...plain, streakExtended: true }).confetti).toBe(true);
    expect(celebrationFor({ ...plain, goalJustReached: true }).confetti).toBe(true);
  });

  it("adds the sparkle after the fanfare for an achievement, even in practice", () => {
    expect(celebrationFor({ ...plain, kind: "PRACTICE", achievements: [{}] })).toEqual({
      confetti: true,
      sounds: ["complete", "unlock"],
    });
  });
});
