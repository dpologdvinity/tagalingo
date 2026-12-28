"use server";
/**
 * Daily-reminder server actions for the settings screen: turn reminders on in this browser (its push subscription and
 * the time), off on every device, or change the time. Each re-checks the session and that reminders are configured
 * (VAPID keys set), and refuses the shared demo account: its reminders would go to everyone who turned them on while
 * trying the demo, and anyone could turn them off. Validation, storage and the rate limit live in `server/reminders`.
 */
import { DEMO_ACCOUNT } from "@/lib/demo";
import { getEnv } from "@/lib/env";
import {
  setReminderTime,
  subscribeToReminders,
  unsubscribeFromReminders,
  type ReminderResult,
} from "@/server/reminders";
import { getCurrentUser } from "@/server/session";

/** Shown instead of the switch on the demo account, and returned if its actions are called anyway. */
const DEMO_REMINDERS = "The shared demo account can’t get reminders. Create your own account to turn them on.";

/** The signed-in learner's id, or the refusal to return when there is none or reminders are switched off. */
async function learnerId(): Promise<{ id: string } | { refusal: ReminderResult }> {
  const user = await getCurrentUser();
  if (!user) return { refusal: { ok: false, error: "Your session has ended. Log in again." } };
  if (!getEnv().VAPID) return { refusal: { ok: false, error: "Reminders aren’t available right now." } };
  if (user.email === DEMO_ACCOUNT.email) return { refusal: { ok: false, error: DEMO_REMINDERS } };
  return { id: user.id };
}

/** `subscription` is the browser's `PushSubscription.toJSON()`; `time` is "HH:MM" in the learner's timezone. */
export async function turnOnRemindersAction(subscription: unknown, time: string): Promise<ReminderResult> {
  const learner = await learnerId();
  return "refusal" in learner ? learner.refusal : subscribeToReminders(learner.id, subscription, String(time));
}

export async function turnOffRemindersAction(): Promise<ReminderResult> {
  const learner = await learnerId();
  return "refusal" in learner ? learner.refusal : unsubscribeFromReminders(learner.id);
}

export async function setReminderTimeAction(time: string): Promise<ReminderResult> {
  const learner = await learnerId();
  return "refusal" in learner ? learner.refusal : setReminderTime(learner.id, String(time));
}
