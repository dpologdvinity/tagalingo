/**
 * Daily-reminder settings for one learner: turning reminders on in a browser (storing its push subscription and the
 * chosen time), turning them off everywhere, and changing the time. Sending lives in `lib/reminders/run.ts`, which
 * the scheduled `reminders:send` script runs.
 *
 * Reminders are on while the learner has at least one subscription. A subscription is validated against the known
 * push services first (`lib/reminders/subscription`, the SSRF guard), and an endpoint already stored for someone
 * else moves to this learner: a browser belongs to whoever turned reminders on in it last. Every change counts
 * against a per-learner rate limit.
 */
import "server-only";
import { db } from "@/lib/db";
import { RATE_LIMITS, remindersKey, retryInMinutes } from "@/lib/rate-limit";
import { parseReminderTime } from "@/lib/reminders/schedule";
import { endpointHost, parseSubscription } from "@/lib/reminders/subscription";
import { lockLearner } from "./lock";
import { consume } from "./rate-limit-db";

/** Devices a learner can get reminders on; turning them on in one more drops the oldest. */
export const MAX_SUBSCRIPTIONS_PER_LEARNER = 10;

export type ReminderResult = { ok: true } | { ok: false; error: string };

const BAD_TIME: ReminderResult = { ok: false, error: "Pick a time from 00:00 to 23:00." };

/** Count one change against the learner's allowance; the refusal to show when it is spent. */
async function spend(userId: string): Promise<ReminderResult | null> {
  const limit = await consume(remindersKey(userId), RATE_LIMITS.reminders);
  return limit.allowed
    ? null
    : { ok: false, error: `Too many changes. Try again in ${retryInMinutes(limit.retryAfterSeconds)}.` };
}

/** The learner's reminder time (minutes after local midnight) and the endpoints of the browsers that get them. */
export async function reminderSettings(userId: string): Promise<{ minutes: number; endpoints: string[] }> {
  const [user, subs] = await Promise.all([
    db.user.findUniqueOrThrow({ where: { id: userId }, select: { reminderMinutes: true } }),
    db.pushSubscription.findMany({ where: { userId }, select: { endpoint: true }, orderBy: { createdAt: "desc" } }),
  ]);
  return { minutes: user.reminderMinutes, endpoints: subs.map((s) => s.endpoint) };
}

/** Turn reminders on in one browser: `subscription` is its `PushSubscription.toJSON()`, `time` is "HH:MM". */
export async function subscribeToReminders(
  userId: string,
  subscription: unknown,
  time: string,
): Promise<ReminderResult> {
  const minutes = parseReminderTime(time);
  if (minutes === null) return BAD_TIME;
  const parsed = parseSubscription(subscription);
  if (!parsed.ok) {
    const host = endpointHost(subscription);
    if (host) console.warn(`reminders: refused a push endpoint on ${host}`);
    return { ok: false, error: "This browser’s push subscription isn’t one we can use." };
  }
  const refused = await spend(userId);
  if (refused) return refused;
  const { endpoint, p256dh, auth } = parsed.subscription;
  await db.$transaction(async (tx) => {
    // Serialises this learner's changes, so two tabs can't both slip under the device cap.
    await lockLearner(tx, userId);
    // A fresh subscription starts with a clean record, whoever held the endpoint before.
    const fresh = { userId, p256dh, auth, createdAt: new Date(), lastSuccessAt: null, failureCount: 0 };
    await tx.pushSubscription.upsert({ where: { endpoint }, create: { endpoint, ...fresh }, update: fresh });
    const extra = await tx.pushSubscription.findMany({
      where: { userId },
      orderBy: { createdAt: "desc" },
      skip: MAX_SUBSCRIPTIONS_PER_LEARNER,
      select: { id: true },
    });
    if (extra.length) await tx.pushSubscription.deleteMany({ where: { id: { in: extra.map((s) => s.id) } } });
    await tx.user.update({ where: { id: userId }, data: { reminderMinutes: minutes } });
  });
  return { ok: true };
}

/** Turn reminders off on every device: all of the learner's subscriptions are deleted. */
export async function unsubscribeFromReminders(userId: string): Promise<ReminderResult> {
  const refused = await spend(userId);
  if (refused) return refused;
  await db.pushSubscription.deleteMany({ where: { userId } });
  return { ok: true };
}

/** Change the reminder time ("HH:MM", the learner's local time). */
export async function setReminderTime(userId: string, time: string): Promise<ReminderResult> {
  const minutes = parseReminderTime(time);
  if (minutes === null) return BAD_TIME;
  const refused = await spend(userId);
  if (refused) return refused;
  await db.user.update({ where: { id: userId }, data: { reminderMinutes: minutes } });
  return { ok: true };
}
