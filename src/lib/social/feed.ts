/**
 * The friends activity feed, as pure functions over rows the app already stores: achievement unlocks (a
 * Wildfire unlock is the streak milestone) and settled league results that promoted the learner. No event
 * table exists; the server loads the raw rows and this file orders, trims and words them.
 */
import { ACHIEVEMENTS } from "@/lib/game/achievements";
import { tierName } from "@/lib/game/league";

/** How far back the feed reaches, and the most items it ever returns. */
export const FEED_DAYS = 14;
export const FEED_MAX_ITEMS = 30;
/** One learner's busy day (a first lesson can unlock several badges) must not fill the whole feed. */
export const FEED_MAX_PER_LEARNER = 3;

export type FeedEvent =
  | { kind: "achievement"; userId: string; at: Date; achievementKey: string; tier: number }
  | { kind: "promotion"; userId: string; at: Date; toTier: number };

/** What the page shows: who, what, when, and the sentence that follows their name. */
export type FeedItem = { id: string; userId: string; at: Date; text: string };

/** The sentence after the learner's name, e.g. "reached a 7-day streak". Unknown keys fall back to a plain phrase. */
export function describeEvent(event: FeedEvent): string {
  if (event.kind === "promotion") return `was promoted to the ${tierName(event.toTier)} league`;
  const def = ACHIEVEMENTS.find((a) => a.key === event.achievementKey);
  if (!def) return "unlocked an achievement";
  const rung = def.tiers[event.tier - 1];
  if (def.key === "wildfire" && rung) return `reached a ${rung.at}-day streak`;
  return `unlocked ${def.title}, level ${event.tier}`;
}

/**
 * A sync that unlocks several tiers of one achievement at once (the back-fill) would read as "level 1",
 * "level 2", "level 3". Keep only the highest tier per learner, achievement and UTC day.
 */
function collapseTiers(events: readonly FeedEvent[]): FeedEvent[] {
  const best = new Map<string, FeedEvent>();
  const rest: FeedEvent[] = [];
  for (const e of events) {
    if (e.kind !== "achievement") {
      rest.push(e);
      continue;
    }
    const key = `${e.userId}|${e.achievementKey}|${e.at.toISOString().slice(0, 10)}`;
    const have = best.get(key);
    if (!have || (have.kind === "achievement" && e.tier > have.tier)) best.set(key, e);
  }
  return [...rest, ...best.values()];
}

/**
 * Newest first, inside the window, at most `FEED_MAX_PER_LEARNER` per learner and `FEED_MAX_ITEMS` in all.
 * Ties on time break by learner then description, so the order is the same on every load.
 */
export function buildFeed(events: readonly FeedEvent[], now: Date): FeedItem[] {
  const since = now.getTime() - FEED_DAYS * 86_400_000;
  const items = collapseTiers(events.filter((e) => e.at.getTime() >= since && e.at.getTime() <= now.getTime()))
    .map((e): FeedItem => ({ id: "", userId: e.userId, at: e.at, text: describeEvent(e) }))
    .sort(
      (a, b) =>
        b.at.getTime() - a.at.getTime() ||
        (a.userId < b.userId ? -1 : a.userId > b.userId ? 1 : 0) ||
        (a.text < b.text ? -1 : 1),
    );
  const perLearner = new Map<string, number>();
  const kept: FeedItem[] = [];
  for (const item of items) {
    const n = perLearner.get(item.userId) ?? 0;
    if (n >= FEED_MAX_PER_LEARNER) continue;
    perLearner.set(item.userId, n + 1);
    kept.push({ ...item, id: `${item.userId}:${item.at.getTime()}:${kept.length}` });
    if (kept.length === FEED_MAX_ITEMS) break;
  }
  return kept;
}
