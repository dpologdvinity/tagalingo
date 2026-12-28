import { describe, expect, it } from "vitest";
import { FEED_DAYS, FEED_MAX_ITEMS, FEED_MAX_PER_LEARNER, buildFeed, describeEvent, type FeedEvent } from "./feed";

const now = new Date("2026-12-29T12:00:00Z");
const ago = (days: number, hours = 0) => new Date(now.getTime() - days * 86_400_000 - hours * 3_600_000);
const unlock = (userId: string, at: Date, achievementKey = "sage", tier = 1): FeedEvent => ({
  kind: "achievement",
  userId,
  at,
  achievementKey,
  tier,
});

describe("describeEvent", () => {
  it("words a Wildfire unlock as a streak milestone", () => {
    expect(describeEvent(unlock("a", now, "wildfire", 2))).toBe("reached a 7-day streak");
  });

  it("names other achievements and their level", () => {
    expect(describeEvent(unlock("a", now, "sage", 2))).toBe("unlocked Sage, level 2");
  });

  it("words a promotion with the tier it reached", () => {
    expect(describeEvent({ kind: "promotion", userId: "a", at: now, toTier: 2 })).toBe(
      "was promoted to the Gold league",
    );
  });

  it("copes with an achievement key the catalogue no longer has", () => {
    expect(describeEvent(unlock("a", now, "retired", 1))).toBe("unlocked an achievement");
  });
});

describe("buildFeed", () => {
  it("orders newest first and breaks ties the same way every time", () => {
    const at = ago(1);
    const a = buildFeed([unlock("b", at), unlock("a", at), unlock("c", ago(0, 2))], now);
    expect(a.map((i) => i.userId)).toEqual(["c", "a", "b"]);
    expect(buildFeed([unlock("a", at), unlock("c", ago(0, 2)), unlock("b", at)], now).map((i) => i.userId)).toEqual([
      "c",
      "a",
      "b",
    ]);
  });

  it("keeps only the last 14 days and nothing from the future", () => {
    const feed = buildFeed(
      [unlock("a", ago(FEED_DAYS, -1)), unlock("b", ago(FEED_DAYS, 1)), unlock("c", new Date(now.getTime() + 60_000))],
      now,
    );
    expect(feed.map((i) => i.userId)).toEqual(["a"]);
  });

  it("limits one learner's items so a first-lesson burst cannot fill the feed", () => {
    const keys = ["sage", "scholar", "wildfire", "regular", "wordsmith", "grammarian"];
    const burst = keys.map((k, i) => unlock("a", ago(0, i), k, 1));
    const feed = buildFeed([...burst, unlock("b", ago(2))], now);
    expect(feed.filter((i) => i.userId === "a")).toHaveLength(FEED_MAX_PER_LEARNER);
    expect(feed.some((i) => i.userId === "b")).toBe(true);
  });

  it("shows one item for tiers of one achievement unlocked together", () => {
    const feed = buildFeed(
      [unlock("a", ago(1), "sage", 1), unlock("a", ago(1), "sage", 2), unlock("a", ago(1), "sage", 3)],
      now,
    );
    expect(feed.map((i) => i.text)).toEqual(["unlocked Sage, level 3"]);
  });

  it("caps the whole feed", () => {
    const many = Array.from({ length: FEED_MAX_ITEMS + 10 }, (_, i) => unlock(`u${i}`, ago(0, 1 + i * 0.1)));
    expect(buildFeed(many, now)).toHaveLength(FEED_MAX_ITEMS);
  });

  it("gives every item a distinct id", () => {
    const feed = buildFeed([unlock("a", ago(1)), unlock("a", ago(1)), unlock("b", ago(1))], now);
    expect(new Set(feed.map((i) => i.id)).size).toBe(feed.length);
  });
});
