/**
 * Monthly challenges on the server: loads the month's rows the pure rules in `lib/game/monthly` tally, and
 * pays a completed challenge once through the gem ledger (`monthly:<yyyy-mm>`) with a `MonthlyBadge`.
 *
 * Nothing is counted separately: progress is summed from `DailyActivity` and the QUEST ledger rows of the
 * learner's local month. `syncMonthlyChallengeInTx` runs at the start of `syncAchievementsInTx`, which every
 * reward path (lessons, practice, speed rounds, quest claims, tests) already calls under `lockLearner`, so any
 * path that moves a metric also settles the challenge. Page loads only read.
 */
import "server-only";
import { db } from "@/lib/db";
import type { Prisma, User } from "@/generated/prisma/client";
import { monthlyKey } from "@/lib/game/gems";
import {
  MONTHLY_CHALLENGES,
  MONTHLY_GEMS,
  daysLeftInMonth,
  monthKey,
  monthName,
  monthlyChallenge,
  monthlyProgress,
  tallyMonth,
  type MonthlyActivity,
} from "@/lib/game/monthly";
import { dayKey } from "@/lib/game/streak";
import { creditGems } from "./gems";

type Client = Prisma.TransactionClient | typeof db;

/** The month's challenge as the learner sees it on /learn. */
export type MonthlyChallengeView = {
  month: string;
  monthName: string;
  key: string;
  title: string;
  target: number;
  progress: number;
  complete: boolean;
  /** The badge (and its gems) has been recorded. */
  earned: boolean;
  gems: number;
  daysLeft: number;
};

/** A challenge paid by one sync. */
export type MonthlyAward = { month: string; title: string; gems: number };

/** A badge as a profile shows it. */
export type MonthlyBadgeView = { month: string; label: string; title: string };

/** Day-key bounds of `month`: every "YYYY-MM-DD" of the month sorts inside them, so the (userId, day) indexes serve the range. */
const monthDays = (month: string) => ({ gte: `${month}-01`, lt: `${month}-32` });

/** The metrics of local `month` for one learner. */
async function monthActivity(client: Client, userId: string, month: string): Promise<MonthlyActivity> {
  const [days, quests] = await Promise.all([
    client.dailyActivity.findMany({
      where: { userId, day: monthDays(month) },
      select: { day: true, xp: true, lessons: true, goalMet: true },
    }),
    client.gemTransaction.findMany({
      where: { userId, reason: "QUEST", day: monthDays(month) },
      select: { day: true },
    }),
  ]);
  return tallyMonth(
    { days: days.map((d) => ({ ...d, sessions: d.lessons })), questDays: quests.map((q) => q.day) },
    month,
  );
}

/**
 * Pay this month's challenge if it is complete and not yet paid. The caller holds the learner lock and passes
 * the balance as it stands in the transaction. One indexed read when the badge is already recorded.
 */
export async function syncMonthlyChallengeInTx(
  tx: Prisma.TransactionClient,
  user: Pick<User, "id" | "gems" | "timezone">,
  now: Date,
): Promise<{ award: MonthlyAward | null; balance: number }> {
  const month = monthKey(now, user.timezone);
  const none = { award: null, balance: user.gems };
  if (await tx.monthlyBadge.findUnique({ where: { userId_month: { userId: user.id, month } } })) return none;
  const def = monthlyChallenge(month);
  if (!monthlyProgress(def, await monthActivity(tx, user.id, month)).complete) return none;

  const title = def.title(month);
  const { credited, balance } = await creditGems(tx, user, dayKey(now, user.timezone), [
    { reason: "MONTHLY_CHALLENGE", sourceKey: monthlyKey(month), amount: MONTHLY_GEMS, label: title },
  ]);
  await tx.monthlyBadge.createMany({
    data: [{ userId: user.id, month, challengeKey: def.key, earnedAt: now }],
    skipDuplicates: true,
  });
  return { award: credited.length > 0 ? { month, title, gems: MONTHLY_GEMS } : null, balance };
}

/** The learner's challenge for their current local month, with progress. Read-only. */
export async function getMonthlyChallenge(
  user: Pick<User, "id" | "timezone">,
  now: Date = new Date(),
): Promise<MonthlyChallengeView> {
  const month = monthKey(now, user.timezone);
  const def = monthlyChallenge(month);
  const [activity, badge] = await Promise.all([
    monthActivity(db, user.id, month),
    db.monthlyBadge.findUnique({ where: { userId_month: { userId: user.id, month } } }),
  ]);
  return {
    month,
    monthName: monthName(month),
    key: def.key,
    title: def.title(month),
    target: def.target,
    ...monthlyProgress(def, activity),
    earned: badge !== null,
    gems: MONTHLY_GEMS,
    daysLeft: daysLeftInMonth(dayKey(now, user.timezone)),
  };
}

/** Every badge the learner has earned, newest month first. Missed months have no row, so they show nothing. */
export async function getMonthlyBadges(userId: string): Promise<MonthlyBadgeView[]> {
  const rows = await db.monthlyBadge.findMany({
    where: { userId },
    orderBy: { month: "desc" },
    select: { month: true, challengeKey: true },
  });
  return rows.map((r) => {
    const def = MONTHLY_CHALLENGES.find((c) => c.key === r.challengeKey);
    return {
      month: r.month,
      label: `${monthName(r.month)} ${r.month.slice(0, 4)}`,
      // A challenge retired from the rotation keeps its badge under a generic title.
      title: def ? def.title(r.month) : `${monthName(r.month)} challenge`,
    };
  });
}
