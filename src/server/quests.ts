/**
 * Daily quests on the server: loads the rows the pure rules in `lib/game/quests` tally, and pays
 * claims through the gem ledger. Nothing is stored per quest; progress is derived from completed
 * attempts, XP events and correct answers, and a claim is the ledger row keyed by `questKey(day, key)`.
 */
import "server-only";
import { db } from "@/lib/db";
import type { Prisma, User } from "@/generated/prisma/client";
import { BOOST, questBoostKey } from "@/lib/game/boost";
import { questKey } from "@/lib/game/gems";
import {
  dailyQuests,
  QUEST_GEMS,
  QUEST_TIERS,
  QUEST_WINDOW_MS,
  isSessionKind,
  questProgress,
  SESSION_KINDS,
  tallyDayActivity,
  type DayActivity,
  type QuestKey,
  type QuestTier,
} from "@/lib/game/quests";
import { dayKey } from "@/lib/game/streak";
import { syncAchievementsInTx, type UnlockedAchievement } from "./achievements";
import { grantBoostInTx } from "./boost";
import { creditGems } from "./gems";
import { lockLearner } from "./lock";
import { RewardsError } from "./rewards-error";
import { settleStreakInTx } from "./streak";

type Client = Prisma.TransactionClient | typeof db;

/** One quest as the learner sees it. */
export type QuestView = {
  key: QuestKey;
  title: string;
  tier: QuestTier;
  gems: number;
  target: number;
  progress: number;
  complete: boolean;
  claimed: boolean;
};

/**
 * Today's metrics for a learner. Loads the last `QUEST_WINDOW_MS` of rows and lets `tallyDayActivity`
 * bucket them by local day. Only correct answers on the learner's own attempts are loaded (a wrong
 * answer never counts), and only the exercises that can matter: listening or tagged with a pattern.
 */
export async function getDayActivity(
  client: Client,
  user: Pick<User, "id" | "timezone">,
  now: Date,
): Promise<DayActivity> {
  const since = new Date(now.getTime() - QUEST_WINDOW_MS);
  const window = { gte: since, lte: now };
  // Answers are bounded by the learner's attempts that touched the window (completed in it, or started
  // in it), so the answers query is an attemptId lookup instead of a join scan over every attempt.
  const windowAttempts = await client.lessonAttempt.findMany({
    where: {
      userId: user.id,
      kind: { in: [...SESSION_KINDS] },
      OR: [{ completedAt: window }, { startedAt: window }],
    },
    select: { id: true },
  });
  const [xpEvents, attempts, answers] = await Promise.all([
    client.xpEvent.findMany({
      where: { userId: user.id, createdAt: window },
      select: { amount: true, createdAt: true },
    }),
    client.lessonAttempt.findMany({
      where: { userId: user.id, kind: { in: [...SESSION_KINDS] }, status: "COMPLETED", completedAt: window },
      select: { kind: true, mistakes: true, completedAt: true },
    }),
    client.attemptAnswer.findMany({
      where: {
        correct: true,
        createdAt: window,
        attemptId: { in: windowAttempts.map((a) => a.id) },
        OR: [{ exercise: { type: "listen_select" } }, { exercise: { patterns: { some: {} } } }],
      },
      select: {
        attemptId: true,
        exerciseId: true,
        createdAt: true,
        exercise: { select: { type: true, _count: { select: { patterns: true } } } },
      },
    }),
  ]);
  return tallyDayActivity(
    {
      xpEvents,
      // completedAt is non-null for COMPLETED rows; the filter above guarantees it.
      // Only lessons, practice and Legendary runs are learning activity; the filter above leaves nothing else,
      // which narrows the type.
      attempts: attempts.flatMap((a) =>
        a.completedAt && isSessionKind(a.kind) ? [{ ...a, kind: a.kind, completedAt: a.completedAt }] : [],
      ),
      answers: answers.map((a) => ({
        attemptId: a.attemptId,
        exerciseId: a.exerciseId,
        createdAt: a.createdAt,
        listening: a.exercise.type === "listen_select",
        grammar: a.exercise._count.patterns > 0,
      })),
    },
    dayKey(now, user.timezone),
    user.timezone,
  );
}

/** Today's quests with progress and claimed state, read in one transaction-free pass. */
async function questViews(client: Client, user: User, now: Date): Promise<QuestView[]> {
  const today = dayKey(now, user.timezone);
  const quests = dailyQuests(user.id, today);
  const [activity, claimedKeys] = await Promise.all([
    getDayActivity(client, user, now),
    client.gemTransaction.findMany({
      where: { userId: user.id, sourceKey: { in: quests.map((q) => questKey(today, q.key)) } },
      select: { sourceKey: true },
    }),
  ]);
  const claimed = new Set(claimedKeys.map((r) => r.sourceKey));
  return quests.map((q) => ({
    key: q.key as QuestKey,
    title: q.title,
    tier: q.tier,
    gems: QUEST_GEMS[q.tier],
    target: q.target,
    ...questProgress(q, activity),
    claimed: claimed.has(questKey(today, q.key)),
  }));
}

/** The learner's three quests for their current local day. */
export function getDailyQuests(user: User, now: Date = new Date()): Promise<QuestView[]> {
  return questViews(db, user, now);
}

/** How many of today's quests are complete but not yet claimed. */
export async function countQuestsReady(tx: Prisma.TransactionClient, user: User, now: Date): Promise<number> {
  return (await questViews(tx, user, now)).filter((q) => q.complete && !q.claimed).length;
}

/**
 * Pay one of today's completed quests. Under the learner lock, after settling the streak, so the
 * "today" it checks is the same one the lesson path uses. A second claim finds its ledger key taken.
 */
export async function claimQuest(
  userId: string,
  key: QuestKey,
  now: Date = new Date(),
): Promise<{ gems: number; achievements: UnlockedAchievement[]; boostMinutes: number }> {
  return db.$transaction(async (tx) => {
    await lockLearner(tx, userId);
    const found = await tx.user.findUnique({ where: { id: userId } });
    if (!found) throw new RewardsError("invalid", "Your session has ended. Log in again.");
    const user = await settleStreakInTx(tx, found, now);
    const today = dayKey(now, user.timezone);

    const quest = dailyQuests(userId, today).find((q) => q.key === key);
    if (!quest) throw new RewardsError("not_today", "That quest isn't one of today's quests.");
    const activity = await getDayActivity(tx, user, now);
    if (!questProgress(quest, activity).complete) throw new RewardsError("not_complete", "Finish the quest first.");

    const gems = QUEST_GEMS[quest.tier];
    const { credited, balance } = await creditGems(tx, user, today, [
      { reason: "QUEST", sourceKey: questKey(today, key), amount: gems, label: quest.title },
    ]);
    if (credited.length === 0) throw new RewardsError("already_claimed", "You already claimed that quest.");
    // Claiming all three of today's quests earns a free boost, once per day (the grant key is the day).
    const claimedToday = await tx.gemTransaction.count({
      where: { userId, sourceKey: { in: dailyQuests(userId, today).map((q) => questKey(today, q.key)) } },
    });
    const boosted =
      claimedToday === QUEST_TIERS.length &&
      (await grantBoostInTx(tx, user, now, { sourceKey: questBoostKey(today), minutes: BOOST.questMinutes })) !== null;
    // The claim counts toward Quest Master (and the boost toward Overdrive), so check for new tiers in the same transaction.
    const unlocks = await syncAchievementsInTx(tx, { id: userId, gems: balance, timezone: user.timezone }, now);
    return { gems, achievements: unlocks.unlocked, boostMinutes: boosted ? BOOST.questMinutes : 0 };
  });
}
