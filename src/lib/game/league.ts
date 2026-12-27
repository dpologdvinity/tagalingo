/**
 * Tiered weekly leagues (the "Barkada League"). Pure rules; `src/server/league.ts` applies them.
 *
 * A league week runs Monday 00:00 UTC to the next Monday for everyone, so all learners compete in the
 * same window regardless of timezone. A learner who earns XP in a week joins a cohort of up to
 * `COHORT_SIZE` learners in their current tier. Once the week is over (plus `SETTLE_GRACE_MS`) the
 * cohort is ranked by that week's XP: the top zone moves up a tier, the bottom zone moves down, the
 * rest stay, and the podium earns gems. Learners with no XP that week join no cohort and keep their tier.
 *
 * Every number here is a tunable constant and is pinned by `league.test.ts`.
 */

/** The ten tiers, lowest first. Names are plain English gems; `color` is the badge fill (decorative). */
export const LEAGUE_TIERS = [
  { name: "Bronze", color: "#b86f3a" },
  { name: "Silver", color: "#8d9aab" },
  { name: "Gold", color: "#e0a100" },
  { name: "Sapphire", color: "#2f6fd6" },
  { name: "Ruby", color: "#d0213a" },
  { name: "Emerald", color: "#17935a" },
  { name: "Amethyst", color: "#8a4fcf" },
  { name: "Pearl", color: "#d9cfc4" },
  { name: "Obsidian", color: "#2b2f3a" },
  { name: "Diamond", color: "#35c1e6" },
] as const;

/** Index of the highest tier. */
export const TOP_TIER = LEAGUE_TIERS.length - 1;

/** Most learners in one cohort. */
export const COHORT_SIZE = 30;
/** Learners in the promotion zone (at most; see `zoneSizes`). */
export const PROMOTE_COUNT = 7;
/** Learners in the demotion zone (at most; see `zoneSizes`). */
export const DEMOTE_COUNT = 5;
/** Cohorts smaller than this demote nobody, so a thin cohort is never punished. */
export const MIN_COHORT_FOR_DEMOTION = 10;
/** A cohort settles this long after its week ends, so a lesson finished at the boundary still counts. */
export const SETTLE_GRACE_MS = 5 * 60_000;

/** Gems for 1st, 2nd and 3rd place. */
export const PODIUM_GEMS = [20, 15, 10] as const;
/** Podium gems need a real race: this many learners in the cohort, and at least this much XP for the learner. */
export const REWARD_MIN_COHORT = 5;
export const REWARD_MIN_XP = 20;

/** The tier clamped into range, as an index into `LEAGUE_TIERS`. */
const clampTier = (tier: number): number => Math.min(TOP_TIER, Math.max(0, tier));

/** Display name of a tier index. */
export const tierName = (tier: number): string => LEAGUE_TIERS[clampTier(tier)].name;

/** Badge colour of a tier index. */
export const tierColor = (tier: number): string => LEAGUE_TIERS[clampTier(tier)].color;

/** The week's identifier: the ISO date (UTC) of its Monday, e.g. "2026-11-02". */
export const weekKey = (now: Date): string => weekStartUtc(now).toISOString().slice(0, 10);

/** First instant of the week named by `key`. */
export const weekKeyStart = (key: string): Date => new Date(`${key}T00:00:00.000Z`);

/** First instant after the week named by `key`. */
export const weekKeyEnd = (key: string): Date => nextWeekStartUtc(weekKeyStart(key));

/** Whether the week named by `key` is over long enough to settle at `now`. */
export const isSettleable = (key: string, now: Date): boolean =>
  now.getTime() >= weekKeyEnd(key).getTime() + SETTLE_GRACE_MS;

/** One cohort member's week: total XP and the moment the latest XP arrived (when they reached that total). */
export type MemberWeek = { userId: string; xp: number; reachedAt: Date };

/**
 * Strict ranking 1..n: more XP first; on equal XP whoever reached the total earlier; then user id so
 * the order is total and stable.
 */
export function rankMembers<T extends MemberWeek>(members: readonly T[]): (T & { rank: number })[] {
  return [...members]
    .sort((a, b) => b.xp - a.xp || a.reachedAt.getTime() - b.reachedAt.getTime() || (a.userId < b.userId ? -1 : 1))
    .map((m, i) => ({ ...m, rank: i + 1 }));
}

/**
 * How many learners move up and down in a cohort of `size`. A tiny cohort still promotes its top half
 * (rounded down, so a learner alone never climbs), nobody demotes below `MIN_COHORT_FOR_DEMOTION`, and
 * the demotion zone is at most half of those who are not promoted, so the zones never overlap and a
 * middle always remains.
 */
export function zoneSizes(size: number): { promote: number; demote: number } {
  const promote = Math.min(PROMOTE_COUNT, Math.floor(size / 2));
  const demote = size < MIN_COHORT_FOR_DEMOTION ? 0 : Math.min(DEMOTE_COUNT, Math.floor((size - promote) / 2));
  return { promote, demote };
}

export type LeagueOutcome = "promoted" | "stayed" | "demoted";

/** What a final rank in a cohort of `size` at `tier` does to the learner's tier. */
export function outcomeFor(input: { tier: number; rank: number; size: number }): {
  outcome: LeagueOutcome;
  toTier: number;
} {
  const { tier } = input;
  const zone = zoneOf(input);
  if (zone === "promote") return { outcome: "promoted", toTier: tier + 1 };
  if (zone === "demote") return { outcome: "demoted", toTier: tier - 1 };
  return { outcome: "stayed", toTier: tier };
}

/** The part of the table a row sits in; zones that cannot apply to the tier (top, lowest) read as "stay". */
export function zoneOf(input: { tier: number; rank: number; size: number }): "promote" | "stay" | "demote" {
  const { tier, rank, size } = input;
  const { promote, demote } = zoneSizes(size);
  if (tier < TOP_TIER && rank <= promote) return "promote";
  if (tier > 0 && rank > size - demote) return "demote";
  return "stay";
}

/** Gems the podium earns: nothing in a thin cohort or for a token amount of XP. */
export function rewardFor(input: { rank: number; size: number; xp: number }): number {
  if (input.size < REWARD_MIN_COHORT || input.xp < REWARD_MIN_XP) return 0;
  return PODIUM_GEMS[input.rank - 1] ?? 0;
}

/** Ledger idempotency key for the podium gems of `rank` in `week`; the ledger is per learner, so this is unique. */
export const leagueSourceKey = (week: string, rank: number): string => `league:${week}:${rank}`;


/** Start of the league week containing `now`. */
export function weekStartUtc(now: Date): Date {
  const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  const daysSinceMonday = (d.getUTCDay() + 6) % 7; // getUTCDay: Sunday = 0
  d.setUTCDate(d.getUTCDate() - daysSinceMonday);
  return d;
}

/** When the current league week ends (and the leaderboard resets). */
export function nextWeekStartUtc(now: Date): Date {
  const d = weekStartUtc(now);
  d.setUTCDate(d.getUTCDate() + 7);
  return d;
}
