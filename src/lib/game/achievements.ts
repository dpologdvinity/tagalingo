/**
 * Achievements: the catalogue of tiered badges and the arithmetic over a learner's stats. Pure; the
 * server (`src/server/achievements.ts`) loads the stats, records unlocks and pays their gems.
 *
 * Nothing is counted separately. Every stat is derived from rows the app already writes:
 *   - streakDays       User.longestStreak (never falls, so a broken streak keeps its badge)
 *   - totalXp          User.totalXp
 *   - lessons          LessonAttempt, COMPLETED, kind LESSON (repeats count)
 *   - perfectLessons   the same with mistakes = 0
 *   - quests           GemTransaction rows with reason QUEST (one per claim)
 *   - grammarMastered  PatternProgress whose decayed strength currently labels "mastered"
 *   - words            words whose introducing lesson is finished (`learnedWords`, as on the Words page)
 *   - nightLessons     lessons completed 22:00-03:59 in the learner's timezone
 *   - morningLessons   lessons completed 05:00-07:59 in the learner's timezone
 *   - practices        LessonAttempt, COMPLETED, kind PRACTICE
 *   - leagueWins       LeagueResult rows ranked first in a cohort that paid the podium (see `rewardFor`)
 *   - leagueTier       the highest league tier index reached (settled results and the current tier)
 *   - following        Follow rows where the learner is the follower
 *   - challengeBest    the best score (pairs matched) of any accepted speed round
 *   - boosts           XpBoostGrant rows: Double XP boosts bought or earned from quests (a grant that extends a running boost counts)
 *   - crownedUnits     UnitCrown rows: units whose checkpoint the learner passed
 *   - stories          StoryProgress rows: distinct stories read to the end at least once
 *
 * A tier is "reached" when its stat is at or above the threshold. Reaching it is recorded once as an
 * `AchievementUnlock` row and pays its gems once, keyed by `achievementCreditKey`, so a stat that later
 * falls (grammar strength decays) never takes a badge away or pays it twice.
 */
import type { GemCredit } from "./gems";
import { tierName } from "./league";

/** Every number an achievement can be measured against; see the module header for where each comes from. */
export type AchievementStats = {
  streakDays: number;
  totalXp: number;
  lessons: number;
  perfectLessons: number;
  quests: number;
  grammarMastered: number;
  words: number;
  nightLessons: number;
  morningLessons: number;
  practices: number;
  leagueWins: number;
  leagueTier: number;
  following: number;
  challengeBest: number;
  boosts: number;
  crownedUnits: number;
  stories: number;
};

export type AchievementKey =
  | "wildfire"
  | "sage"
  | "scholar"
  | "sharpshooter"
  | "quest_master"
  | "grammarian"
  | "wordsmith"
  | "night_owl"
  | "early_bird"
  | "regular"
  | "league_champion"
  | "league_climber"
  | "friendly"
  | "speedster"
  | "overdrive"
  | "unit_champion"
  | "storyteller";

/** One rung: reach `at` on the stat to earn `gems`. */
export type AchievementTier = { at: number; gems: number };

export type AchievementDef = {
  key: AchievementKey;
  title: string;
  /** A Tagalog tagline, shown under the title. */
  tagalog: string;
  stat: keyof AchievementStats;
  /** What reaching a threshold means, e.g. "Keep a 7-day streak". */
  goal: (target: number) => string;
  /** Ascending thresholds. */
  tiers: readonly AchievementTier[];
};

const plural = (n: number, one: string, many = `${one}s`): string =>
  `${n.toLocaleString("en")} ${n === 1 ? one : many}`;

/**
 * The catalogue, in display order. Thresholds for stats the course bounds (words, grammar patterns) stay
 * below what the course holds; a test checks them against the shipped content (units and lessons with approved exercises, not all of `course.yaml`), so a content cut fails loudly.
 * Mastery is read after decay, so Grammarian's top tier leaves headroom under the pattern count.
 *
 * Changing the timezone re-buckets history for Night Owl and Early Bird, since the current timezone is
 * applied to every past completion. That can unlock one retroactively; it is accepted.
 *
 * Gem rewards grow with the tier; the whole catalogue pays `CATALOGUE_GEMS` once per learner, which is
 * what a long-time learner collects at their first completion or quest claim after launch.
 */
export const ACHIEVEMENTS: readonly AchievementDef[] = [
  {
    key: "wildfire",
    title: "Wildfire",
    tagalog: "Apoy na hindi namamatay",
    stat: "streakDays",
    goal: (n) => `Keep a ${n}-day streak`,
    tiers: [
      { at: 3, gems: 5 },
      { at: 7, gems: 10 },
      { at: 14, gems: 20 },
      { at: 30, gems: 40 },
      { at: 100, gems: 100 },
    ],
  },
  {
    key: "sage",
    title: "Sage",
    tagalog: "Marunong",
    stat: "totalXp",
    goal: (n) => `Earn ${n.toLocaleString("en")} XP in total`,
    tiers: [
      { at: 100, gems: 5 },
      { at: 500, gems: 10 },
      { at: 1000, gems: 20 },
      { at: 5000, gems: 50 },
      { at: 10000, gems: 100 },
    ],
  },
  {
    key: "scholar",
    title: "Scholar",
    tagalog: "Masipag",
    stat: "lessons",
    goal: (n) => `Complete ${plural(n, "lesson")}`,
    tiers: [
      { at: 5, gems: 5 },
      { at: 25, gems: 15 },
      { at: 100, gems: 40 },
      { at: 250, gems: 80 },
    ],
  },
  {
    key: "sharpshooter",
    title: "Sharpshooter",
    tagalog: "Walang mintis",
    stat: "perfectLessons",
    goal: (n) => `Finish ${plural(n, "lesson")} with no mistakes`,
    tiers: [
      { at: 1, gems: 5 },
      { at: 10, gems: 15 },
      { at: 50, gems: 40 },
      { at: 100, gems: 80 },
    ],
  },
  {
    key: "quest_master",
    title: "Quest Master",
    tagalog: "Manlalakbay",
    stat: "quests",
    goal: (n) => `Claim ${plural(n, "daily quest")}`,
    tiers: [
      { at: 5, gems: 10 },
      { at: 25, gems: 30 },
      { at: 100, gems: 80 },
    ],
  },
  {
    key: "grammarian",
    title: "Grammarian",
    tagalog: "Dalubwika",
    stat: "grammarMastered",
    goal: (n) => `Master ${plural(n, "grammar pattern")}`,
    tiers: [
      { at: 1, gems: 10 },
      { at: 3, gems: 20 },
      { at: 8, gems: 50 },
      { at: 12, gems: 80 },
    ],
  },
  {
    key: "wordsmith",
    title: "Wordsmith",
    tagalog: "Mayaman sa salita",
    stat: "words",
    goal: (n) => `Learn ${plural(n, "word")} by finishing their lessons`,
    tiers: [
      { at: 25, gems: 5 },
      { at: 50, gems: 15 },
      { at: 100, gems: 40 },
    ],
  },
  {
    key: "night_owl",
    title: "Night Owl",
    tagalog: "Gising pa",
    stat: "nightLessons",
    goal: () => "Finish a lesson between 10 pm and 4 am",
    tiers: [{ at: 1, gems: 10 }],
  },
  {
    key: "early_bird",
    title: "Early Bird",
    tagalog: "Maagang ibon",
    stat: "morningLessons",
    goal: () => "Finish a lesson between 5 am and 8 am",
    tiers: [{ at: 1, gems: 10 }],
  },
  {
    key: "regular",
    title: "Regular",
    tagalog: "Suki",
    stat: "practices",
    goal: (n) => `Finish ${plural(n, "practice session")}`,
    tiers: [
      { at: 10, gems: 10 },
      { at: 50, gems: 40 },
    ],
  },
  {
    key: "league_champion",
    title: "Barkada Champion",
    tagalog: "Kampeon ng barkada",
    stat: "leagueWins",
    goal: (n) => `Finish first in ${plural(n, "weekly league")}`,
    tiers: [
      { at: 1, gems: 20 },
      { at: 3, gems: 40 },
      { at: 10, gems: 100 },
    ],
  },
  {
    key: "league_climber",
    title: "Climber",
    tagalog: "Paakyat",
    stat: "leagueTier",
    goal: (n) => `Reach the ${tierName(n)} league`,
    // Tier indexes: Gold, Emerald, Diamond. The last rung is the top tier, so every rung is reachable.
    tiers: [
      { at: 2, gems: 15 },
      { at: 5, gems: 40 },
      { at: 9, gems: 100 },
    ],
  },
  {
    key: "friendly",
    title: "Friendly",
    tagalog: "Kaibigan ng lahat",
    stat: "following",
    goal: (n) => `Follow ${plural(n, "learner")}`,
    tiers: [
      { at: 1, gems: 5 },
      { at: 5, gems: 10 },
      { at: 10, gems: 20 },
    ],
  },
  {
    key: "speedster",
    title: "Speedster",
    tagalog: "Mabilis",
    stat: "challengeBest",
    goal: (n) => `Match ${plural(n, "pair")} in one speed round`,
    // The server caps a 60 s round at 150 pairs (`CHALLENGE.minMsPerPair`); a test keeps the top rung well below.
    tiers: [
      { at: 10, gems: 10 },
      { at: 20, gems: 20 },
      { at: 30, gems: 40 },
    ],
  },
  {
    key: "overdrive",
    title: "Overdrive",
    tagalog: "Doble-sigla",
    stat: "boosts",
    goal: (n) => `Buy or earn ${plural(n, "Double XP boost")}`,
    tiers: [
      { at: 1, gems: 5 },
      { at: 5, gems: 15 },
      { at: 20, gems: 40 },
    ],
  },
  {
    key: "unit_champion",
    title: "Unit Champion",
    tagalog: "Kampeon ng aralin",
    stat: "crownedUnits",
    goal: (n) => `Pass the checkpoint of ${plural(n, "unit")}`,
    // Only units with approved exercises can host a checkpoint (three today); a test keeps the top rung within
    // that. Add rungs as units ship.
    tiers: [
      { at: 1, gems: 10 },
      { at: 2, gems: 20 },
      { at: 3, gems: 40 },
    ],
  },
  {
    key: "storyteller",
    title: "Storyteller",
    tagalog: "Kuwentista",
    stat: "stories",
    goal: (n) => `Read ${plural(n, "story", "stories")} to the end`,
    // One rung for the first story and one for every story shipped today; a test keeps the top rung within the
    // shipped stories. Add rungs as stories ship.
    tiers: [
      { at: 1, gems: 5 },
      { at: 4, gems: 15 },
    ],
  },
];

/** Gems if every tier of every achievement is earned. */
export const CATALOGUE_GEMS = ACHIEVEMENTS.reduce((sum, a) => sum + a.tiers.reduce((s, t) => s + t.gems, 0), 0);

/** Local hours (0-23) that count for Night Owl and Early Bird; the server turns these into SQL. */
export const NIGHT_HOURS = { from: 22, to: 4 } as const;
export const MORNING_HOURS = { from: 5, to: 8 } as const;

/** Ledger idempotency key for one tier's gems. Tiers are 1-based. */
export const achievementCreditKey = (key: AchievementKey, tier: number): string => `achievement:${key}:${tier}`;

/** One achievement as the learner sees it. */
export type AchievementProgress = {
  key: AchievementKey;
  title: string;
  tagalog: string;
  /** Tiers reached, 0 to `tiers`. */
  tier: number;
  tiers: number;
  /** The next rung, or null once the last is reached. */
  next: AchievementTier | null;
  /** The stat, capped at `target`. */
  progress: number;
  /** The next threshold, or the last one when complete. */
  target: number;
  complete: boolean;
  /** Describes the next threshold (the last one when complete). */
  goal: string;
};

/**
 * Where each achievement stands. `floor` holds tiers already unlocked: a stat that has since fallen
 * (decayed grammar strength) still shows the badge, aiming for the rung after it.
 */
export function achievementProgress(
  stats: AchievementStats,
  floor: Partial<Record<AchievementKey, number>> = {},
): AchievementProgress[] {
  return ACHIEVEMENTS.map((a) => {
    const value = stats[a.stat];
    const derived = a.tiers.filter((t) => value >= t.at).length;
    const tier = Math.max(derived, Math.min(floor[a.key] ?? 0, a.tiers.length));
    const next = a.tiers[tier] ?? null;
    const target = (next ?? a.tiers[a.tiers.length - 1]).at;
    return {
      key: a.key,
      title: a.title,
      tagalog: a.tagalog,
      tier,
      tiers: a.tiers.length,
      next,
      progress: Math.min(value, target),
      target,
      complete: next === null,
      goal: a.goal(target),
    };
  });
}

/** A tier the learner has reached, with the gems it pays. */
export type ReachedTier = { key: AchievementKey; title: string; tier: number; gems: number };

/** Every tier whose threshold the stats meet, achievement by achievement, lowest tier first. */
export function reachedTiers(stats: AchievementStats): ReachedTier[] {
  return ACHIEVEMENTS.flatMap((a) =>
    a.tiers.flatMap((t, i) =>
      stats[a.stat] >= t.at ? [{ key: a.key, title: a.title, tier: i + 1, gems: t.gems }] : [],
    ),
  );
}

/** Reached tiers not yet recorded; `unlocked` holds `"<key>:<tier>"` strings. */
export function newlyReached(stats: AchievementStats, unlocked: ReadonlySet<string>): ReachedTier[] {
  return reachedTiers(stats).filter((r) => !unlocked.has(`${r.key}:${r.tier}`));
}

/** The credit that pays one reached tier. */
export function achievementCredit(r: ReachedTier): GemCredit {
  return {
    reason: "ACHIEVEMENT",
    sourceKey: achievementCreditKey(r.key, r.tier),
    amount: r.gems,
    label: `${r.title}, tier ${r.tier}`,
  };
}

/** An achievement with the time each tier was unlocked (null while locked), for display. */
export type AchievementView = AchievementProgress & {
  unlockedAt: (Date | null)[];
  /** Tiers the stats have reached whose unlock and gems are not recorded yet (paid at the next completion). */
  pending: { tier: number; gems: number }[];
};

/**
 * The `count` achievements worth showing on the profile: the most recently unlocked first, then the
 * ones closest to their next tier. An achievement that is finished and old makes way for fresh ones.
 */
export function featuredAchievements<T extends AchievementView>(views: readonly T[], count: number): T[] {
  const latest = (v: T): number => Math.max(0, ...v.unlockedAt.map((d) => d?.getTime() ?? 0));
  const closeness = (v: T): number => (v.complete ? 0 : v.progress / v.target);
  const recent = views.filter((v) => latest(v) > 0).sort((a, b) => latest(b) - latest(a));
  const rest = views.filter((v) => latest(v) === 0).sort((a, b) => closeness(b) - closeness(a));
  return [...recent, ...rest].slice(0, count);
}
