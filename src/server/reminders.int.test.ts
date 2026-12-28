/**
 * Integration tests for turning daily reminders on and off: subscriptions are validated before they are stored,
 * an endpoint follows whoever turned reminders on last, a learner keeps at most a few devices, and every change is
 * rate limited.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { db } from "@/lib/db";
import { RATE_LIMITS } from "@/lib/rate-limit";
import {
  MAX_SUBSCRIPTIONS_PER_LEARNER,
  reminderSettings,
  setReminderTime,
  subscribeToReminders,
  unsubscribeFromReminders,
} from "./reminders";

let n = 0;
const uniq = () => `${Date.now()}-${n++}`;
const p256dh = Buffer.concat([Buffer.from([4]), Buffer.alloc(64, 7)]).toString("base64url");
const auth = Buffer.alloc(16, 3).toString("base64url");
const browserSub = (endpoint = `https://fcm.googleapis.com/fcm/send/${uniq()}`) => ({
  endpoint,
  expirationTime: null,
  keys: { p256dh, auth },
});

let userId: string;
beforeEach(async () => {
  const user = await db.user.create({
    data: { email: `rem-${uniq()}@test.local`, name: "Reminders", passwordHash: "x" },
  });
  userId = user.id;
});

describe("subscribeToReminders", () => {
  it("stores the subscription and the chosen time", async () => {
    const sub = browserSub();
    expect(await subscribeToReminders(userId, sub, "07:45")).toEqual({ ok: true });
    const row = await db.pushSubscription.findUniqueOrThrow({ where: { endpoint: sub.endpoint } });
    expect(row).toMatchObject({ userId, p256dh, auth, failureCount: 0, lastSuccessAt: null });
    expect(await reminderSettings(userId)).toEqual({ minutes: 7 * 60 + 45, endpoints: [sub.endpoint] });
  });

  it("refuses an endpoint outside the push services, or a malformed time, and stores nothing", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    expect(await subscribeToReminders(userId, browserSub("https://169.254.169.254/latest"), "19:00")).toEqual({
      ok: false,
      error: "This browser’s push subscription isn’t one we can use.",
    });
    expect(await subscribeToReminders(userId, browserSub(), "25:00")).toEqual({
      ok: false,
      error: "Pick a time from 00:00 to 23:00.",
    });
    expect(await db.pushSubscription.count({ where: { userId } })).toBe(0);
    vi.restoreAllMocks();
  });

  it("logs only the host of a refused endpoint, so an unlisted push service shows up", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    await subscribeToReminders(userId, browserSub("https://jmt17.google.com/fcm/send/SECRET-TOKEN"), "19:00");
    expect(warn).toHaveBeenCalledWith("reminders: refused a push endpoint on jmt17.google.com");
    expect(JSON.stringify(warn.mock.calls)).not.toContain("SECRET-TOKEN");
    warn.mockRestore();
  });

  it("moves a browser's subscription to whoever turned reminders on last", async () => {
    const sub = browserSub();
    await subscribeToReminders(userId, sub, "19:00");
    const other = await db.user.create({
      data: { email: `rem-other-${uniq()}@test.local`, name: "Other", passwordHash: "x" },
    });
    await subscribeToReminders(other.id, { ...sub, keys: { p256dh, auth } }, "08:00");
    expect(await db.pushSubscription.findUniqueOrThrow({ where: { endpoint: sub.endpoint } })).toMatchObject({
      userId: other.id,
    });
    expect((await reminderSettings(userId)).endpoints).toEqual([]);
  });

  it(`keeps the ${MAX_SUBSCRIPTIONS_PER_LEARNER} newest devices`, async () => {
    const endpoints: string[] = [];
    for (let i = 0; i <= MAX_SUBSCRIPTIONS_PER_LEARNER; i++) {
      const sub = browserSub();
      endpoints.push(sub.endpoint);
      await subscribeToReminders(userId, sub, "19:00");
    }
    const kept = (await reminderSettings(userId)).endpoints;
    expect(kept).toHaveLength(MAX_SUBSCRIPTIONS_PER_LEARNER);
    expect(kept).not.toContain(endpoints[0]);
  });
});

describe("turning reminders off and changing the time", () => {
  it("off removes every device's subscription", async () => {
    await subscribeToReminders(userId, browserSub(), "19:00");
    await subscribeToReminders(userId, browserSub(), "19:00");
    expect(await unsubscribeFromReminders(userId)).toEqual({ ok: true });
    expect(await db.pushSubscription.count({ where: { userId } })).toBe(0);
  });

  it("changes the time without touching subscriptions", async () => {
    await subscribeToReminders(userId, browserSub(), "19:00");
    expect(await setReminderTime(userId, "06:30")).toEqual({ ok: true });
    expect(await reminderSettings(userId)).toMatchObject({ minutes: 390 });
    expect(await setReminderTime(userId, "6:30pm")).toEqual({ ok: false, error: "Pick a time from 00:00 to 23:00." });
    // After 23:00 the scheduler might not run again before midnight.
    expect(await setReminderTime(userId, "23:30")).toEqual({ ok: false, error: "Pick a time from 00:00 to 23:00." });
  });
});

describe("rate limit", () => {
  it(`allows ${RATE_LIMITS.reminders.limit} changes an hour, then says when to retry`, async () => {
    for (let i = 0; i < RATE_LIMITS.reminders.limit; i++)
      expect((await setReminderTime(userId, "19:00")).ok).toBe(true);
    const limited = await subscribeToReminders(userId, browserSub(), "19:00");
    expect(limited).toEqual({
      ok: false,
      error: expect.stringMatching(/^Too many changes\. Try again in \d+ minutes?\.$/),
    });
    expect(await db.pushSubscription.count({ where: { userId } })).toBe(0);
    expect((await unsubscribeFromReminders(userId)).ok).toBe(false);
  });
});
