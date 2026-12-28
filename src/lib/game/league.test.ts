import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  COHORT_SIZE,
  LEAGUE_TIERS,
  REWARD_MIN_COHORT,
  REWARD_MIN_XP,
  SETTLE_GRACE_MS,
  TOP_TIER,
  isSettleable,
  leagueSourceKey,
  nextWeekStartUtc,
  outcomeFor,
  rankMembers,
  rewardFor,
  tierName,
  weekKey,
  weekKeyEnd,
  weekKeyStart,
  weekStartUtc,
  zoneOf,
  zoneSizes,
} from "./league";

describe("weekStartUtc", () => {
  it("returns Monday 00:00 UTC for a mid-week instant", () => {
    // 2026-11-07 is a Saturday.
    expect(weekStartUtc(new Date("2026-11-07T15:00:00Z")).toISOString()).toBe("2026-11-02T00:00:00.000Z");
  });

  it("treats Monday midnight as the start of the new week", () => {
    expect(weekStartUtc(new Date("2026-11-09T00:00:00Z")).toISOString()).toBe("2026-11-09T00:00:00.000Z");
  });

  it("puts Sunday in the week that began the previous Monday", () => {
    expect(weekStartUtc(new Date("2026-11-08T23:59:59Z")).toISOString()).toBe("2026-11-02T00:00:00.000Z");
  });
});

describe("nextWeekStartUtc", () => {
  it("is seven days after the current week start", () => {
    expect(nextWeekStartUtc(new Date("2026-11-07T15:00:00Z")).toISOString()).toBe("2026-11-09T00:00:00.000Z");
  });
});

describe("tier ladder", () => {
  it("has ten tiers, lowest first, with unique readable names", () => {
    expect(LEAGUE_TIERS.map((t) => t.name)).toEqual([
      "Bronze",
      "Silver",
      "Gold",
      "Sapphire",
      "Ruby",
      "Emerald",
      "Amethyst",
      "Pearl",
      "Obsidian",
      "Diamond",
    ]);
    expect(new Set(LEAGUE_TIERS.map((t) => t.name)).size).toBe(LEAGUE_TIERS.length);
    expect(TOP_TIER).toBe(9);
  });

  it("clamps out-of-range tiers", () => {
    expect(tierName(-3)).toBe("Bronze");
    expect(tierName(99)).toBe("Diamond");
  });
});

describe("weekKey", () => {
  it("is the ISO date of the league week's Monday", () => {
    expect(weekKey(new Date("2026-11-07T15:00:00Z"))).toBe("2026-11-02");
  });

  it("round-trips through weekKeyStart / weekKeyEnd", () => {
    expect(weekKeyStart("2026-11-02").toISOString()).toBe("2026-11-02T00:00:00.000Z");
    expect(weekKeyEnd("2026-11-02").toISOString()).toBe("2026-11-09T00:00:00.000Z");
  });
});

describe("isSettleable", () => {
  it("waits for the grace period after the week ends", () => {
    expect(isSettleable("2026-11-02", new Date("2026-11-09T00:00:00Z"))).toBe(false);
    expect(isSettleable("2026-11-02", new Date(Date.parse("2026-11-09T00:00:00Z") + SETTLE_GRACE_MS))).toBe(true);
  });
});

describe("rankMembers", () => {
  const at = (s: string) => new Date(`2026-11-0${s}:00Z`);
  it("sorts by XP, then by who reached their total first, then by id", () => {
    const ranked = rankMembers([
      { userId: "c", xp: 50, reachedAt: at("4T10:00") },
      { userId: "a", xp: 80, reachedAt: at("5T10:00") },
      { userId: "b", xp: 50, reachedAt: at("3T10:00") },
      { userId: "d", xp: 50, reachedAt: at("3T10:00") },
    ]);
    expect(ranked.map((m) => [m.userId, m.rank])).toEqual([
      ["a", 1],
      ["b", 2],
      ["d", 3],
      ["c", 4],
    ]);
  });
});

describe("zone sizes", () => {
  it.each([
    [0, 0, 0],
    [1, 0, 0],
    [2, 1, 0],
    [3, 1, 0],
    [9, 4, 0],
    [10, 5, 2],
    [14, 7, 3],
    [17, 7, 5],
    [30, 7, 5],
  ])("a cohort of %i promotes %i and demotes %i", (size, promote, demote) => {
    expect(zoneSizes(size)).toEqual({ promote, demote });
  });

  it("never overlaps the zones and always leaves someone in between from 14 learners up", () => {
    for (let size = 0; size <= COHORT_SIZE; size++) {
      const z = zoneSizes(size);
      expect(z.promote + z.demote).toBeLessThanOrEqual(size);
      if (size >= 14) expect(z.promote + z.demote).toBeLessThan(size);
    }
  });
});

describe("outcomeFor", () => {
  it("promotes the top zone one tier", () => {
    expect(outcomeFor({ tier: 2, rank: 3, size: 30 })).toEqual({ outcome: "promoted", toTier: 3 });
    expect(outcomeFor({ tier: 2, rank: 7, size: 30 })).toEqual({ outcome: "promoted", toTier: 3 });
  });
  it("keeps the middle where it is", () => {
    expect(outcomeFor({ tier: 2, rank: 8, size: 30 })).toEqual({ outcome: "stayed", toTier: 2 });
    expect(outcomeFor({ tier: 2, rank: 25, size: 30 })).toEqual({ outcome: "stayed", toTier: 2 });
  });
  it("demotes the bottom zone one tier", () => {
    expect(outcomeFor({ tier: 2, rank: 26, size: 30 })).toEqual({ outcome: "demoted", toTier: 1 });
    expect(outcomeFor({ tier: 2, rank: 30, size: 30 })).toEqual({ outcome: "demoted", toTier: 1 });
  });
  it("keeps the top tier on top and the lowest tier at the bottom", () => {
    expect(outcomeFor({ tier: TOP_TIER, rank: 1, size: 30 })).toEqual({ outcome: "stayed", toTier: TOP_TIER });
    expect(outcomeFor({ tier: 0, rank: 30, size: 30 })).toEqual({ outcome: "stayed", toTier: 0 });
  });
  it("does not demote anyone in a small cohort", () => {
    expect(outcomeFor({ tier: 3, rank: 9, size: 9 })).toEqual({ outcome: "stayed", toTier: 3 });
  });
});

describe("zoneOf", () => {
  it("labels rows for the page, hiding zones that cannot apply to the tier", () => {
    expect(zoneOf({ tier: 1, rank: 1, size: 30 })).toBe("promote");
    expect(zoneOf({ tier: 1, rank: 15, size: 30 })).toBe("stay");
    expect(zoneOf({ tier: 1, rank: 30, size: 30 })).toBe("demote");
    expect(zoneOf({ tier: TOP_TIER, rank: 1, size: 30 })).toBe("stay");
    expect(zoneOf({ tier: 0, rank: 30, size: 30 })).toBe("stay");
  });
});

describe("rewardFor", () => {
  it("pays the podium of a real cohort", () => {
    expect(rewardFor({ rank: 1, size: 30, xp: 100 })).toBe(20);
    expect(rewardFor({ rank: 2, size: 30, xp: 100 })).toBe(15);
    expect(rewardFor({ rank: 3, size: 30, xp: 100 })).toBe(10);
    expect(rewardFor({ rank: 4, size: 30, xp: 100 })).toBe(0);
  });
  it("pays nothing in a tiny cohort or for a token amount of XP", () => {
    expect(rewardFor({ rank: 1, size: REWARD_MIN_COHORT - 1, xp: 100 })).toBe(0);
    expect(rewardFor({ rank: 1, size: 30, xp: REWARD_MIN_XP - 1 })).toBe(0);
    expect(rewardFor({ rank: 1, size: REWARD_MIN_COHORT, xp: REWARD_MIN_XP })).toBe(20);
  });
});

describe("leagueSourceKey", () => {
  it("is unique per week and rank", () => {
    expect(leagueSourceKey("2026-11-02", 2)).toBe("league:2026-11-02:2");
  });
});

describe("the database cap", () => {
  it("matches COHORT_SIZE, so retuning one cannot silently diverge from the other", () => {
    const sql = readFileSync("prisma/migrations/20261228120000_leagues/migration.sql", "utf8");
    expect(sql).toContain(`CHECK ("size" >= 0 AND "size" <= ${COHORT_SIZE})`);
  });
});
