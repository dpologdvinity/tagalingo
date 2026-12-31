/**
 * The one writer of `DailyActivity`: adds a session's XP and count to the learner's local day and stamps
 * `goalMet` the moment the day's XP reaches their daily goal. The stamp is what friend streaks and the
 * monthly "goal days" challenge read, so it is set when it happened and never cleared: a goal changed later
 * doesn't rewrite a past day. The caller holds `lockLearner`.
 */
import "server-only";
import type { DailyActivity, Prisma } from "@/generated/prisma/client";

/** Add `add.xp` and `add.lessons` to `day` ("YYYY-MM-DD", local) for `user`, stamping the goal if it is now reached. */
export async function recordDailyActivity(
  tx: Prisma.TransactionClient,
  user: { id: string; dailyGoalXp: number },
  day: string,
  add: { xp: number; lessons: number },
): Promise<DailyActivity> {
  const where = { userId_day: { userId: user.id, day } };
  const row = await tx.dailyActivity.upsert({
    where,
    create: { userId: user.id, day, xp: add.xp, lessons: add.lessons, goalMet: add.xp >= user.dailyGoalXp },
    update: { xp: { increment: add.xp }, lessons: { increment: add.lessons } },
  });
  if (row.goalMet || row.xp < user.dailyGoalXp) return row;
  return tx.dailyActivity.update({ where, data: { goalMet: true } });
}
