import { describe, expect, it } from "vitest";
import {
  ACHIEVEMENTS,
  achievementCreditKey,
  achievementProgress,
  newlyReached,
  reachedTiers,
  type AchievementStats,
} from "./achievements";

const zero: AchievementStats = {
  streakDays: 0,
  totalXp: 0,
  lessons: 0,
  perfectLessons: 0,
  quests: 0,
  grammarMastered: 0,
  words: 0,
  nightLessons: 0,
  morningLessons: 0,
  practices: 0,
};

const find = (stats: AchievementStats, key: string) => achievementProgress(stats).find((p) => p.key === key)!;

describe("catalogue", () => {
  it("pins every achievement's thresholds", () => {
    expect(ACHIEVEMENTS.map((a) => [a.key, a.tiers.map((t) => t.at)])).toEqual([
      ["wildfire", [3, 7, 14, 30, 100]],
      ["sage", [100, 500, 1000, 5000, 10000]],
      ["scholar", [5, 25, 100, 250]],
      ["sharpshooter", [1, 10, 50, 100]],
      ["quest_master", [5, 25, 100]],
      ["grammarian", [1, 5, 15]],
      ["wordsmith", [50, 200, 500]],
      ["night_owl", [1]],
      ["early_bird", [1]],
      ["regular", [10, 50]],
    ]);
  });

  it("has unique keys, ascending thresholds and positive whole gem rewards", () => {
    expect(new Set(ACHIEVEMENTS.map((a) => a.key)).size).toBe(ACHIEVEMENTS.length);
    for (const a of ACHIEVEMENTS) {
      expect(a.tiers.length).toBeGreaterThan(0);
      a.tiers.forEach((t, i) => {
        expect(Number.isInteger(t.gems) && t.gems > 0).toBe(true);
        if (i > 0) expect(t.at).toBeGreaterThan(a.tiers[i - 1].at);
      });
    }
  });

  it("pays more for harder tiers of the same achievement", () => {
    for (const a of ACHIEVEMENTS) {
      a.tiers.forEach((t, i) => {
        if (i > 0) expect(t.gems).toBeGreaterThanOrEqual(a.tiers[i - 1].gems);
      });
    }
  });
});

describe("achievementProgress", () => {
  it("starts every achievement at tier 0 aiming for its first threshold", () => {
    for (const p of achievementProgress(zero)) {
      expect(p.tier).toBe(0);
      expect(p.progress).toBe(0);
      expect(p.target).toBe(ACHIEVEMENTS.find((a) => a.key === p.key)!.tiers[0].at);
      expect(p.complete).toBe(false);
    }
  });

  it("reports the tier reached and progress toward the next", () => {
    const p = find({ ...zero, streakDays: 9 }, "wildfire");
    expect(p).toMatchObject({ tier: 2, progress: 9, target: 14, complete: false });
    expect(p.next).toEqual({ at: 14, gems: expect.any(Number) });
  });

  it("counts a stat exactly at a threshold as reaching it", () => {
    expect(find({ ...zero, totalXp: 100 }, "sage").tier).toBe(1);
    expect(find({ ...zero, totalXp: 99 }, "sage").tier).toBe(0);
  });

  it("caps progress at the last threshold once the achievement is complete", () => {
    const p = find({ ...zero, lessons: 900 }, "scholar");
    expect(p).toMatchObject({ tier: 4, progress: 250, target: 250, complete: true, next: null });
  });

  it("never lets a stored tier floor go backwards when the stat has dropped", () => {
    const [p] = achievementProgress({ ...zero, grammarMastered: 0 }, { grammarian: 2 }).filter(
      (x) => x.key === "grammarian",
    );
    expect(p.tier).toBe(2);
    expect(p.target).toBe(15);
  });

  it("a floor lower than the derived tier changes nothing", () => {
    const p = achievementProgress({ ...zero, grammarMastered: 15 }, { grammarian: 1 }).find(
      (x) => x.key === "grammarian",
    )!;
    expect(p.tier).toBe(3);
  });
});

describe("reachedTiers and newlyReached", () => {
  it("lists every tier reached, each achievement's tiers in order", () => {
    const reached = reachedTiers({ ...zero, streakDays: 7, perfectLessons: 1 });
    expect(reached.map((r) => [r.key, r.tier])).toEqual([
      ["wildfire", 1],
      ["wildfire", 2],
      ["sharpshooter", 1],
    ]);
  });

  it("carries the gem reward and a stable ledger key", () => {
    const [first] = reachedTiers({ ...zero, streakDays: 3 });
    expect(first.gems).toBe(ACHIEVEMENTS[0].tiers[0].gems);
    expect(achievementCreditKey("wildfire", 1)).toBe("achievement:wildfire:1");
  });

  it("drops tiers already unlocked", () => {
    const stats = { ...zero, streakDays: 14, totalXp: 120 };
    const have = new Set(["wildfire:1", "wildfire:2"]);
    expect(newlyReached(stats, have).map((r) => `${r.key}:${r.tier}`)).toEqual(["wildfire:3", "sage:1"]);
  });

  it("is empty for a brand-new learner", () => {
    expect(reachedTiers(zero)).toEqual([]);
  });
});
