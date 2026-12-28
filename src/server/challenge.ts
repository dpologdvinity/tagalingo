/**
 * The speed round on the server. `startRound` records the round (the server's clock is the only
 * clock that counts) and hands the client a pool of the learner's learned words, which are public
 * course data. `finishRound` is the only way a round pays: under the learner lock it checks the
 * timing and caps the score (`validateFinish`), flips `finishedAt` once, and writes XP (doubled by a
 * running boost), the personal best and any Speedster tier. A repeated finish returns the stored
 * result and pays nothing more.
 */
import "server-only";
import { db } from "@/lib/db";
import { challengeMs } from "@/lib/env";
import type { User } from "@/generated/prisma/client";
import { CHALLENGE, challengeXp, dedupeWords, validateFinish, type ChallengeWord } from "@/lib/game/challenge";
import { dayKey } from "@/lib/game/streak";
import { RATE_LIMITS } from "@/lib/rate-limit";
import { rng, shuffle } from "@/lib/random";
import { syncAchievementsInTx, type UnlockedAchievement } from "./achievements";
import { recordXpEvents } from "./boost";
import { learnedWordRows } from "./learned-words";
import { joinLeagueIfEarned } from "./league";
import { lockLearner } from "./lock";
import { consume } from "./rate-limit-db";
import { settleStreakInTx } from "./streak";

export type ChallengeErrorCode =
  | "not_enough_words"
  | "not_found"
  | "too_early"
  | "too_late"
  | "invalid"
  | "already_saved"
  | "rate_limited"
  | "session";

/** A refusal with learner-facing copy; actions return the message and map anything else to a generic one. */
export class ChallengeError extends Error {
  constructor(
    readonly code: ChallengeErrorCode,
    message: string,
  ) {
    super(message);
    this.name = "ChallengeError";
  }
}

const REFUSALS: Record<"too_early" | "too_late" | "invalid", string> = {
  too_early: "That round hasn't finished yet.",
  too_late: "That round ran out of time before it was saved. Start a new one.",
  invalid: "That score isn't valid.",
};

/** A round as the client plays it. */
export type StartedRound = { roundId: string; durationMs: number; words: ChallengeWord[] };

/** Words available for a round (deduplicated), or fewer than `CHALLENGE.minWords` when the learner has not learned enough. */
async function roundWords(userId: string): Promise<ChallengeWord[]> {
  const { words } = await learnedWordRows(db, userId);
  return dedupeWords(words.map((w) => ({ id: w.id, tagalog: w.tagalog, english: w.english })));
}

/** What the card on /learn shows: the personal best and whether the learner has words to play with. */
export async function getChallengeCard(userId: string): Promise<{ best: number; canPlay: boolean; seconds: number }> {
  const [best, words] = await Promise.all([
    db.challengeRound.aggregate({ where: { userId, finishedAt: { not: null } }, _max: { score: true } }),
    roundWords(userId),
  ]);
  return { best: best._max.score ?? 0, canPlay: words.length >= CHALLENGE.minWords, seconds: challengeMs() / 1000 };
}

/**
 * Start a round: record it and return a shuffled pool of the learner's words. A learner has one live
 * round: starting a new one abandons (deletes) any unfinished one, so rounds can't be run in parallel,
 * and starts are rate-limited. `durationMs` is injected (default: the server setting) so tests don't
 * depend on the environment.
 */
export async function startRound(
  userId: string,
  now: Date = new Date(),
  durationMs: number = challengeMs(),
): Promise<StartedRound> {
  const limit = await consume(`challenge:start:${userId}`, RATE_LIMITS.challengeStart, now);
  if (!limit.allowed) {
    throw new ChallengeError("rate_limited", `Too many rounds. Try again in ${limit.retryAfterSeconds} seconds.`);
  }
  const words = await roundWords(userId);
  if (words.length < CHALLENGE.minWords) {
    throw new ChallengeError(
      "not_enough_words",
      `Learn at least ${CHALLENGE.minWords} words first. Finish a few lessons, then come back.`,
    );
  }
  const pool = shuffle(words, rng(Math.floor(Math.random() * 2 ** 32))).slice(0, CHALLENGE.poolSize);
  const round = await db.$transaction(async (tx) => {
    await lockLearner(tx, userId);
    await tx.challengeRound.deleteMany({ where: { userId, finishedAt: null } });
    return tx.challengeRound.create({ data: { userId, startedAt: now, durationMs } });
  });
  return { roundId: round.id, durationMs, words: pool };
}

/** What the results screen shows. */
export type RoundResult = {
  score: number;
  /** The server lowered the claimed score to what is physically possible. */
  capped: boolean;
  /** Base XP and the boost bonus on top of it. */
  xp: number;
  boostBonus: number;
  /** The best score before this round, and whether this one beat it. */
  previousBest: number;
  newBest: boolean;
  /** A day's XP rounds are used up: this round paid no XP. */
  xpLimitReached: boolean;
  todayXp: number;
  dailyGoalXp: number;
  goalJustReached: boolean;
  achievements: UnlockedAchievement[];
  /** The finish was already recorded; nothing was paid again. */
  alreadyDone: boolean;
};

/** Finish round `roundId` with the client's `claimed` score. Idempotent per round. */
export async function finishRound(
  userId: string,
  roundId: string,
  claimed: number,
  now: Date = new Date(),
): Promise<RoundResult> {
  const result = await db.$transaction(async (tx) => {
    await lockLearner(tx, userId);
    const found = await tx.user.findUnique({ where: { id: userId } });
    if (!found) throw new ChallengeError("session", "Your session has ended. Log in again.");
    const round = await tx.challengeRound.findFirst({ where: { id: roundId, userId } });
    if (!round) throw new ChallengeError("not_found", "That round doesn't exist.");
    const user: User = await settleStreakInTx(tx, found, now);
    const today = dayKey(now, user.timezone);
    const activity = await tx.dailyActivity.findUnique({ where: { userId_day: { userId, day: today } } });
    const todayXp = activity?.xp ?? 0;

    const others = await tx.challengeRound.aggregate({
      where: { userId, finishedAt: { not: null }, id: { not: roundId } },
      _max: { score: true },
    });
    const previousBest = others._max.score ?? 0;

    if (round.finishedAt) {
      // A replay: report what was stored, pay nothing.
      return {
        score: round.score ?? 0,
        capped: false,
        xp: round.xpAwarded,
        boostBonus: round.xpBonus,
        previousBest,
        newBest: false,
        xpLimitReached: false,
        todayXp,
        dailyGoalXp: user.dailyGoalXp,
        goalJustReached: false,
        achievements: [],
        alreadyDone: true,
      };
    }

    const check = validateFinish({
      startedAt: round.startedAt,
      finishedAt: now,
      durationMs: round.durationMs,
      claimed,
    });
    if (!check.ok) throw new ChallengeError(check.code, REFUSALS[check.code]);

    // XP rounds already paid on this local day (rows from the last 48 h always contain it).
    const recent = await tx.challengeRound.findMany({
      where: { userId, xpAwarded: { gt: 0 }, finishedAt: { gte: new Date(now.getTime() - 48 * 3_600_000) } },
      select: { finishedAt: true },
    });
    const paidToday = recent.filter((r) => r.finishedAt && dayKey(r.finishedAt, user.timezone) === today).length;
    const base = challengeXp(check.score, paidToday);
    const { bonus } = await recordXpEvents(tx, user, now, base, "challenge");
    const earned = base + bonus;

    // Compare-and-swap, so even without the lock a round could not be finished twice.
    const flipped = await tx.challengeRound.updateMany({
      where: { id: roundId, finishedAt: null },
      data: { finishedAt: now, score: check.score, xpAwarded: base, xpBonus: bonus },
    });
    if (flipped.count !== 1) throw new ChallengeError("already_saved", "That round was already saved.");

    let activityXp = todayXp;
    if (earned > 0) {
      await tx.user.update({ where: { id: userId }, data: { totalXp: { increment: earned } } });
      const row = await tx.dailyActivity.upsert({
        where: { userId_day: { userId, day: today } },
        create: { userId, day: today, xp: earned, lessons: 0 },
        update: { xp: { increment: earned } },
      });
      activityXp = row.xp;
    }
    const unlocks = await syncAchievementsInTx(tx, { id: userId, gems: user.gems, timezone: user.timezone }, now);
    return {
      score: check.score,
      capped: check.capped,
      xp: base,
      boostBonus: bonus,
      previousBest,
      newBest: check.score > previousBest && check.score > 0,
      xpLimitReached: paidToday >= CHALLENGE.xpRoundsPerDay,
      todayXp: activityXp,
      dailyGoalXp: user.dailyGoalXp,
      goalJustReached: todayXp < user.dailyGoalXp && activityXp >= user.dailyGoalXp,
      achievements: unlocks.unlocked,
      alreadyDone: false,
    };
  });
  // Like a lesson, the first XP of a league week seats the learner in a cohort, after the round committed.
  if (!result.alreadyDone && result.xp > 0) {
    await joinLeagueIfEarned(userId, now).catch((e) => console.error("league join failed", e));
  }
  return result;
}
