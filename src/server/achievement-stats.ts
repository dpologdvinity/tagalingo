/**
 * Loads the numbers achievements are measured against (see `lib/game/achievements` for what each one
 * means) with a handful of aggregate queries. It takes the Prisma client as an argument, and does not
 * import `server-only` or the lazy `db`, so the seed script can run it on its own client; app code
 * reaches it through `server/achievements.ts`.
 */
import type { Prisma, PrismaClient } from "@/generated/prisma/client";
import { MORNING_HOURS, NIGHT_HOURS, type AchievementStats } from "@/lib/game/achievements";
import { REWARD_MIN_COHORT, REWARD_MIN_XP } from "@/lib/game/league";
import { effectiveStrength, strengthLabel } from "@/lib/game/strength";
import { learnedWordRows } from "./learned-words";

type Client = Prisma.TransactionClient | PrismaClient;

/** Lessons completed in the night and morning windows of the learner's local clock. */
async function timeOfDayLessons(client: Client, userId: string, timezone: string) {
  // completedAt is a UTC timestamp without a zone: tag it UTC first, then read the clock in `timezone`.
  const [row] = await client.$queryRaw<{ night: number; morning: number }[]>`
    SELECT
      COUNT(*) FILTER (WHERE h >= ${NIGHT_HOURS.from} OR h < ${NIGHT_HOURS.to})::int AS night,
      COUNT(*) FILTER (WHERE h >= ${MORNING_HOURS.from} AND h < ${MORNING_HOURS.to})::int AS morning
    FROM (
      SELECT EXTRACT(HOUR FROM ("completedAt" AT TIME ZONE 'UTC') AT TIME ZONE ${timezone})::int AS h
      FROM "LessonAttempt"
      WHERE "userId" = ${userId} AND kind = 'LESSON' AND status = 'COMPLETED' AND "completedAt" IS NOT NULL
    ) AS completed`;
  return { night: row?.night ?? 0, morning: row?.morning ?? 0 };
}

/** Words whose introducing lesson the learner has finished: the same rule as the Words page. */
async function wordsLearned(client: Client, userId: string): Promise<number> {
  return (await learnedWordRows(client, userId)).words.length;
}

/** Patterns whose strength, decayed to `now`, currently labels "mastered". */
async function masteredPatterns(client: Client, userId: string, now: Date): Promise<number> {
  const rows = await client.patternProgress.findMany({
    where: { userId, attempts: { gt: 0 } },
    select: { strength: true, attempts: true, lastPracticedAt: true },
  });
  return rows.filter(
    (r) => strengthLabel(effectiveStrength(r.strength, r.lastPracticedAt, now), r.attempts) === "mastered",
  ).length;
}

/** The learner's current achievement stats. Reads inside the caller's transaction when given one. */
export async function loadAchievementStats(
  client: Client,
  userId: string,
  now: Date = new Date(),
): Promise<AchievementStats> {
  const user = await client.user.findUniqueOrThrow({
    where: { id: userId },
    select: { timezone: true, longestStreak: true, currentStreak: true, totalXp: true, leagueTier: true },
  });
  const completed = { userId, status: "COMPLETED" } as const;
  const [
    lessons,
    perfectLessons,
    practices,
    quests,
    grammarMastered,
    words,
    timeOfDay,
    leagueWins,
    bestTier,
    following,
    best,
    boosts,
    crownedUnits,
    legendaryUnits,
  ] = await Promise.all([
    client.lessonAttempt.count({ where: { ...completed, kind: "LESSON" } }),
    client.lessonAttempt.count({ where: { ...completed, kind: "LESSON", mistakes: 0 } }),
    client.lessonAttempt.count({ where: { ...completed, kind: "PRACTICE" } }),
    client.gemTransaction.count({ where: { userId, reason: "QUEST" } }),
    masteredPatterns(client, userId, now),
    wordsLearned(client, userId),
    timeOfDayLessons(client, userId, user.timezone),
    // A win is a first place that paid the podium: the same eligibility as `rewardFor` (a test pins it).
    client.leagueResult.count({
      where: { userId, rank: 1, cohortSize: { gte: REWARD_MIN_COHORT }, xp: { gte: REWARD_MIN_XP } },
    }),
    client.leagueResult.aggregate({ where: { userId }, _max: { toTier: true } }),
    client.follow.count({ where: { followerId: userId } }),
    client.challengeRound.aggregate({ where: { userId, finishedAt: { not: null } }, _max: { score: true } }),
    client.xpBoostGrant.count({ where: { userId } }),
    client.unitCrown.count({ where: { userId } }),
    client.unitLegendary.count({ where: { userId } }),
  ]);
  return {
    streakDays: Math.max(user.longestStreak, user.currentStreak),
    totalXp: user.totalXp,
    lessons,
    perfectLessons,
    quests,
    grammarMastered,
    words,
    nightLessons: timeOfDay.night,
    morningLessons: timeOfDay.morning,
    practices,
    leagueWins,
    leagueTier: Math.max(user.leagueTier, bestTier._max.toTier ?? 0),
    following,
    challengeBest: best._max.score ?? 0,
    boosts,
    crownedUnits,
    legendaryUnits,
  };
}
