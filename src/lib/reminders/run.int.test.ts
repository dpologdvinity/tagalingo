/**
 * Integration tests for the reminder sender against Postgres, with a fake push service: who gets a reminder, what it
 * says, the once-a-day claim under overlapping runs, and how failed pushes prune subscriptions.
 */
import { beforeEach, describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import { MAX_PUSH_FAILURES, sendDueReminders, type PushPayload, type PushResult, type PushTarget } from "./run";

let n = 0;
const uniq = () => `${Date.now()}-${n++}`;

// 19:30 UTC: due for a 19:00 reminder in UTC.
const NOW = new Date("2026-12-28T19:30:00Z");
const TODAY = "2026-12-28";

const p256dh = Buffer.concat([Buffer.from([4]), Buffer.alloc(64, 7)]).toString("base64url");
const auth = Buffer.alloc(16, 3).toString("base64url");

async function learner(data: Record<string, unknown> = {}, subscriptions = 1) {
  const user = await db.user.create({
    data: {
      email: `remind-${uniq()}@test.local`,
      name: "Reminded",
      passwordHash: "x",
      timezone: "UTC",
      reminderMinutes: 19 * 60,
      currentStreak: 12,
      longestStreak: 12,
      lastStreakDay: "2026-12-27",
      ...data,
    },
  });
  const endpoints: string[] = [];
  for (let i = 0; i < subscriptions; i++) {
    const endpoint = `https://fcm.googleapis.com/fcm/send/${uniq()}`;
    await db.pushSubscription.create({ data: { userId: user.id, endpoint, p256dh, auth } });
    endpoints.push(endpoint);
  }
  return { user, endpoints };
}

/** A push service that records what it was sent and answers from `answer` (delivered by default). */
function fakePush(answer: (target: PushTarget) => PushResult | Promise<PushResult> = () => ({ ok: true })) {
  const sent: { endpoint: string; payload: PushPayload; ttlSeconds: number }[] = [];
  const send = async (target: PushTarget, payload: PushPayload, ttlSeconds: number) => {
    sent.push({ endpoint: target.endpoint, payload, ttlSeconds });
    return answer(target);
  };
  return { send, sent, to: (endpoints: string[]) => sent.filter((s) => endpoints.includes(s.endpoint)) };
}

beforeEach(async () => {
  // Only this file makes subscriptions; start each test with none so earlier learners are not due again.
  await db.pushSubscription.deleteMany();
});

describe("sendDueReminders", () => {
  it("sends today's reminder to every device of a due learner, once", async () => {
    const { user, endpoints } = await learner({ streakFreezes: 1 }, 2);
    const push = fakePush();

    const summary = await sendDueReminders(db, push.send, NOW);

    expect(push.to(endpoints)).toHaveLength(2);
    const { payload } = push.to(endpoints)[0];
    expect(payload).toMatchObject({ url: "/learn", tag: "daily-reminder" });
    expect(payload.body).toContain("Your 12-day streak is waiting.");
    expect(summary).toMatchObject({ reminded: 1, pushes: 2, delivered: 2, removed: 0, failed: 0 });

    const after = await db.user.findUniqueOrThrow({ where: { id: user.id } });
    expect(after.lastReminderAt).toEqual(NOW);
    const subs = await db.pushSubscription.findMany({ where: { userId: user.id } });
    expect(subs.every((s) => s.lastSuccessAt?.getTime() === NOW.getTime() && s.failureCount === 0)).toBe(true);

    // Running again later the same day sends nothing.
    await sendDueReminders(db, push.send, new Date("2026-12-28T21:00:00Z"));
    expect(push.to(endpoints)).toHaveLength(2);
  });

  it("skips learners before their time, with today's goal met, or without a subscription", async () => {
    const early = await learner({ reminderMinutes: 20 * 60 });
    const done = await learner({ dailyGoalXp: 20 });
    await db.dailyActivity.create({ data: { userId: done.user.id, day: TODAY, xp: 25, lessons: 2 } });
    const unsubscribed = await learner({}, 0);
    const push = fakePush();

    await sendDueReminders(db, push.send, NOW);

    expect(push.to([...early.endpoints, ...done.endpoints])).toEqual([]);
    const untouched = await db.user.findMany({
      where: { id: { in: [early.user.id, done.user.id, unsubscribed.user.id] } },
    });
    expect(untouched.every((u) => u.lastReminderAt === null)).toBe(true);
  });

  it("sends one reminder when two runs overlap", async () => {
    const { endpoints } = await learner();
    // A slow push service keeps the first run busy while the second starts.
    const push = fakePush(() => new Promise((resolve) => setTimeout(() => resolve({ ok: true }), 50)));

    await Promise.all([sendDueReminders(db, push.send, NOW), sendDueReminders(db, push.send, NOW)]);

    expect(push.to(endpoints)).toHaveLength(1);
  });

  it("deletes a subscription the push service says is gone, and counts other failures", async () => {
    const gone = await learner();
    const expired = await learner();
    const flaky = await learner();
    const push = fakePush((t) =>
      t.endpoint === gone.endpoints[0]
        ? { ok: false, gone: true, status: 410 }
        : t.endpoint === expired.endpoints[0]
          ? { ok: false, gone: true, status: 404 }
          : { ok: false, gone: false, status: 503 },
    );

    const summary = await sendDueReminders(db, push.send, NOW);

    expect(summary).toMatchObject({ reminded: 3, pushes: 3, delivered: 0, removed: 2, failed: 1 });
    expect(await db.pushSubscription.count({ where: { userId: { in: [gone.user.id, expired.user.id] } } })).toBe(0);
    const left = await db.pushSubscription.findFirstOrThrow({ where: { userId: flaky.user.id } });
    expect(left).toMatchObject({ failureCount: 1, lastSuccessAt: null });
  });

  it(`drops a subscription after ${MAX_PUSH_FAILURES} failures in a row, and a success resets the count`, async () => {
    const healthy = await learner();
    const broken = await learner();
    await db.pushSubscription.update({
      where: { endpoint: healthy.endpoints[0] },
      data: { failureCount: MAX_PUSH_FAILURES - 1 },
    });
    await db.pushSubscription.update({
      where: { endpoint: broken.endpoints[0] },
      data: { failureCount: MAX_PUSH_FAILURES - 1 },
    });
    const push = fakePush((t) => (t.endpoint === healthy.endpoints[0] ? { ok: true } : { ok: false, gone: false }));

    await sendDueReminders(db, push.send, NOW);

    expect(await db.pushSubscription.findUnique({ where: { endpoint: broken.endpoints[0] } })).toBeNull();
    expect(await db.pushSubscription.findUniqueOrThrow({ where: { endpoint: healthy.endpoints[0] } })).toMatchObject({
      failureCount: 0,
    });
  });

  it("keeps going when the push service throws", async () => {
    const first = await learner();
    const second = await learner();
    const push = fakePush((t) => {
      if (t.endpoint === first.endpoints[0]) throw new Error("socket hang up");
      return { ok: true };
    });

    const summary = await sendDueReminders(db, push.send, NOW);

    expect(push.to(second.endpoints)).toHaveLength(1);
    expect(summary).toMatchObject({ reminded: 2, delivered: 1, failed: 1 });
  });

  it("lets the push service hold a reminder only until the learner's midnight", async () => {
    // 19:30 UTC is 22:30 in Istanbul (UTC+3): 90 minutes of the day left.
    const late = await learner({ timezone: "Europe/Istanbul", reminderMinutes: 22 * 60 });
    const early = await learner();
    const push = fakePush();
    await sendDueReminders(db, push.send, NOW);
    expect(push.to(late.endpoints)[0].ttlSeconds).toBe(90 * 60);
    // 19:30 UTC leaves 4.5 hours in UTC: capped at 4.
    expect(push.to(early.endpoints)[0].ttlSeconds).toBe(4 * 3600);
  });

  it("says when no freeze covers today", async () => {
    const { endpoints } = await learner({ streakFreezes: 0 });
    const push = fakePush();
    await sendDueReminders(db, push.send, NOW);
    expect(push.to(endpoints)[0].payload.body).toContain("No streak freeze covers today");
  });
});
