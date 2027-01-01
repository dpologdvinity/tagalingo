import { checkpointableUnits, legendaryUnits, playableWords } from "@/test/shipped-content";
import { describe, expect, it } from "vitest";
import { CHALLENGE } from "./challenge";
import { TOP_TIER } from "./league";
import { loadCourseFile } from "@/lib/content/course";
import { COURSE_FILE } from "@/lib/content/paths";
import {
  ACHIEVEMENTS,
  achievementCreditKey,
  achievementProgress,
  featuredAchievements,
  type AchievementView,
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
  leagueWins: 0,
  leagueTier: 0,
  following: 0,
  challengeBest: 0,
  boosts: 0,
  crownedUnits: 0,
  legendaryUnits: 0,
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
      ["grammarian", [1, 3, 8, 12]],
      ["wordsmith", [25, 50, 100]],
      ["night_owl", [1]],
      ["early_bird", [1]],
      ["regular", [10, 50]],
      ["league_champion", [1, 3, 10]],
      ["league_climber", [2, 5, 9]],
      ["friendly", [1, 5, 10]],
      ["speedster", [10, 20, 30]],
      ["overdrive", [1, 5, 20]],
      ["unit_champion", [1, 2, 3]],
      ["legend", [1, 3, 5]],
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

describe("catalogue against the shipped course", () => {
  const course = loadCourseFile(COURSE_FILE);
  const top = (key: string) => ACHIEVEMENTS.find((a) => a.key === key)!.tiers.at(-1)!.at;

  it("never asks for more words than the shipped lessons teach", () => {
    // Only lessons with exercises can be finished, so words from unshipped units don't count.
    expect(top("wordsmith")).toBeLessThanOrEqual(playableWords());
  });

  it("never asks for more pairs than a human round allows, with a wide margin", () => {
    const ceiling = Math.floor((CHALLENGE.defaultSeconds * 1000) / CHALLENGE.minMsPerPair);
    expect(top("speedster")).toBeLessThanOrEqual(ceiling / 2);
  });

  it("never asks for more crowned units than shipped units can host a checkpoint", () => {
    expect(top("unit_champion")).toBeLessThanOrEqual(checkpointableUnits());
  });

  it("keeps every Legend rung within the units that can host a Legendary run", () => {
    const legend = ACHIEVEMENTS.find((a) => a.key === "legend")!;
    for (const tier of legend.tiers) expect(tier.at).toBeLessThanOrEqual(legendaryUnits());
    expect(legendaryUnits()).toBeGreaterThanOrEqual(5);
  });

  it("never asks for a league tier above Diamond", () => {
    expect(top("league_climber")).toBeLessThanOrEqual(TOP_TIER);
    // Reaching the top tier is the last rung: every tier below it is a rung or a step on the way.
    expect(top("league_climber")).toBe(TOP_TIER);
  });

  it("names the league tier each rung asks for", () => {
    const climber = ACHIEVEMENTS.find((a) => a.key === "league_climber")!;
    expect(climber.goal(2)).toBe("Reach the Gold league");
    expect(climber.goal(9)).toBe("Reach the Diamond league");
  });

  it("never asks for more grammar patterns than the course has, with room for decay", () => {
    // Mastery is read after decay, so the top tier must not need every pattern mastered at once.
    expect(top("grammarian")).toBeLessThan(course.grammar.length);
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
    expect(p.target).toBe(8);
  });

  it("a floor lower than the derived tier changes nothing", () => {
    const p = achievementProgress({ ...zero, grammarMastered: 12 }, { grammarian: 1 }).find(
      (x) => x.key === "grammarian",
    )!;
    expect(p.tier).toBe(4);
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

describe("featuredAchievements", () => {
  const view = (stats: AchievementStats, unlocked: Record<string, string>): AchievementView[] =>
    achievementProgress(stats).map((p) => ({
      ...p,
      pending: [],
      unlockedAt: Array.from({ length: p.tiers }, (_, i) => {
        const at = unlocked[`${p.key}:${i + 1}`];
        return at ? new Date(at) : null;
      }),
    }));

  it("puts the most recent unlocks first, then the closest to a next tier", () => {
    const views = view(
      { ...zero, totalXp: 100, streakDays: 3, lessons: 4, practices: 9 },
      { "sage:1": "2026-12-01T00:00:00Z", "wildfire:1": "2026-12-20T00:00:00Z" },
    );
    expect(featuredAchievements(views, 3).map((v) => v.key)).toEqual(["wildfire", "sage", "regular"]);
  });

  it("returns fewer than asked when there are fewer achievements", () => {
    expect(featuredAchievements(view(zero, {}).slice(0, 2), 3)).toHaveLength(2);
  });
});
