/**
 * One run of the daily-reminder sender (`npm run reminders:send`). Plain Node: it takes a Prisma client and a push
 * sender instead of importing `server-only` modules, so the script, the integration tests and the end-to-end test
 * can each pass their own (the tests pass a fake push service).
 *
 * For every learner with a push subscription it asks `reminderDecision` whether today's reminder is due, then
 * claims it under the learner's row lock (`SELECT … FOR UPDATE`, the same lock lessons and the shop take) by
 * re-reading the learner, deciding again on fresh data and stamping `lastReminderAt`. Only then are pushes sent,
 * outside the transaction. So overlapping runs, or a run every 15 minutes, send at most one reminder per learner per
 * local day; a run that dies after the claim sends none that day rather than risking two.
 *
 * Push results prune subscriptions: 404 or 410 (the browser unsubscribed or the subscription expired) deletes it at
 * once; any other failure counts towards `MAX_PUSH_FAILURES` in a row, and a delivery resets the count.
 */
import type { PrismaClient } from "@/generated/prisma/client";
import { dayKey } from "@/lib/game/streak";
import { reminderMessage, type ReminderMessage } from "./copy";
import { reminderDecision, reminderTtlSeconds } from "./schedule";
import type { StoredSubscription } from "./subscription";

/** Consecutive failed pushes after which a subscription is dropped (about a week of daily reminders). */
export const MAX_PUSH_FAILURES = 7;

/** Learners read per query while looking for due reminders. */
const BATCH = 500;

export type PushTarget = StoredSubscription;

/** What the service worker receives: the message plus a `tag`, so a newer reminder replaces an unread one. */
export type PushPayload = ReminderMessage & { tag: "daily-reminder" };

/** `gone`: the push service says the subscription no longer exists (404 or 410). */
export type PushResult = { ok: true } | { ok: false; gone: boolean; status?: number };

/** `ttlSeconds`: how long the push service may hold the push for an offline device (see `reminderTtlSeconds`). */
export type PushSender = (target: PushTarget, payload: PushPayload, ttlSeconds: number) => Promise<PushResult>;

export type ReminderRunSummary = {
  /** Learners who were sent today's reminder. */
  reminded: number;
  /** Pushes attempted, one per subscription. */
  pushes: number;
  delivered: number;
  /** Subscriptions deleted: gone, or failing too often. */
  removed: number;
  /** Pushes that failed without the subscription being deleted. */
  failed: number;
};

/** Claim today's reminder for `userId` and return what it should say, or null when it is not (or no longer) due. */
async function claim(
  prisma: PrismaClient,
  userId: string,
  now: Date,
): Promise<{ message: ReminderMessage; ttlSeconds: number } | null> {
  return prisma.$transaction(async (tx) => {
    // The shared per-learner lock (server/lock.ts), written out because this module runs outside Next.js.
    await tx.$queryRaw`SELECT id FROM "User" WHERE id = ${userId} FOR UPDATE`;
    const user = await tx.user.findUnique({ where: { id: userId } });
    if (!user) return null;
    const today = dayKey(now, user.timezone);
    const activity = await tx.dailyActivity.findUnique({ where: { userId_day: { userId, day: today } } });
    const todayXp = activity?.xp ?? 0;
    const decision = reminderDecision({
      now,
      timeZone: user.timezone,
      reminderMinutes: user.reminderMinutes,
      lastReminderAt: user.lastReminderAt,
      todayXp,
      dailyGoalXp: user.dailyGoalXp,
    });
    if (!decision.send) return null;
    await tx.user.update({ where: { id: userId }, data: { lastReminderAt: now } });
    return {
      message: reminderMessage({ today: decision.today, streak: user, todayXp, dailyGoalXp: user.dailyGoalXp }),
      ttlSeconds: reminderTtlSeconds(now, user.timezone),
    };
  });
}

/** Push `payload` to one subscription and record the outcome on it. */
async function deliver(
  prisma: PrismaClient,
  send: PushSender,
  sub: PushTarget & { id: string; failureCount: number },
  payload: PushPayload,
  ttlSeconds: number,
  now: Date,
): Promise<"delivered" | "removed" | "failed"> {
  let result: PushResult;
  try {
    result = await send({ endpoint: sub.endpoint, p256dh: sub.p256dh, auth: sub.auth }, payload, ttlSeconds);
  } catch (error) {
    // A socket error or a bug in the sender: counted like any other failure, and the run goes on.
    console.error(`push failed for subscription ${sub.id}:`, error instanceof Error ? error.message : error);
    result = { ok: false, gone: false };
  }
  if (result.ok) {
    await prisma.pushSubscription.updateMany({
      where: { id: sub.id },
      data: { lastSuccessAt: now, failureCount: 0 },
    });
    return "delivered";
  }
  if (result.gone || sub.failureCount + 1 >= MAX_PUSH_FAILURES) {
    // deleteMany: the learner may have turned reminders off (deleting the row) while the push was in flight.
    await prisma.pushSubscription.deleteMany({ where: { id: sub.id } });
    return "removed";
  }
  await prisma.pushSubscription.updateMany({ where: { id: sub.id }, data: { failureCount: { increment: 1 } } });
  return "failed";
}

/** Send every reminder due at `now`. Safe to run at any interval, and concurrently with itself. */
export async function sendDueReminders(
  prisma: PrismaClient,
  send: PushSender,
  now: Date = new Date(),
): Promise<ReminderRunSummary> {
  const summary: ReminderRunSummary = { reminded: 0, pushes: 0, delivered: 0, removed: 0, failed: 0 };
  let cursor: string | undefined;
  for (;;) {
    const learners = await prisma.user.findMany({
      where: { pushSubscriptions: { some: {} } },
      select: { id: true, timezone: true, reminderMinutes: true, lastReminderAt: true, dailyGoalXp: true },
      orderBy: { id: "asc" },
      take: BATCH,
      ...(cursor ? { skip: 1, cursor: { id: cursor } } : {}),
    });
    if (learners.length === 0) break;
    cursor = learners[learners.length - 1].id;

    for (const learner of learners) {
      // A cheap first look without today's XP: most learners are not due at a given hour. `claim` decides for real.
      const first = reminderDecision({
        now,
        timeZone: learner.timezone,
        reminderMinutes: learner.reminderMinutes,
        lastReminderAt: learner.lastReminderAt,
        todayXp: 0,
        dailyGoalXp: learner.dailyGoalXp,
      });
      if (!first.send) continue;
      const claimed = await claim(prisma, learner.id, now);
      if (!claimed) continue;
      summary.reminded++;
      const payload: PushPayload = { ...claimed.message, tag: "daily-reminder" };
      const subs = await prisma.pushSubscription.findMany({ where: { userId: learner.id } });
      for (const sub of subs) {
        summary.pushes++;
        summary[await deliver(prisma, send, sub, payload, claimed.ttlSeconds, now)]++;
      }
    }
  }
  return summary;
}
