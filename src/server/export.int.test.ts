/** Integration tests for the data export: it holds the learner's own record, including usernames and follows, and nothing of anyone else's. */
import { describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import { buildExport } from "./export";

let n = 0;
const uniq = () => `${Date.now()}-${n++}`;
async function newUser(label: string, extra: { profilePrivate?: boolean } = {}) {
  const tag = uniq().replace(/-/g, "_");
  return db.user.create({
    data: {
      email: `${label}-${tag}@test.local`,
      name: label,
      passwordHash: "secret-hash",
      username: `${label}_${tag}`.slice(0, 20),
      ...extra,
    },
  });
}

describe("buildExport", () => {
  it("holds the learner's profile, settings, answers and follows, without the password hash", async () => {
    const [me, pub, priv, fan] = [
      await newUser("me"),
      await newUser("pub"),
      await newUser("priv", { profilePrivate: true }),
      await newUser("fan"),
    ];
    const sentAt = new Date("2026-12-27T11:00:00Z");
    await db.user.update({
      where: { id: me.id },
      data: { theme: "dark", reminderMinutes: 7 * 60 + 30, lastReminderAt: sentAt, emailVerified: sentAt },
    });
    // A day from now: the export lists only a change link that hasn't expired, so a fixed date would turn this
    // test red once the calendar passes it.
    const pendingUntil = new Date(Date.now() + 86_400_000);
    await db.accountToken.create({
      data: {
        id: `tok-${uniq()}`,
        userId: me.id,
        kind: "EMAIL_CHANGE",
        verifierHash: "stored-verifier-hash",
        email: "pending@test.local",
        expiresAt: pendingUntil,
      },
    });
    const endpoint = `https://fcm.googleapis.com/fcm/send/${uniq()}`;
    await db.pushSubscription.create({
      data: { userId: me.id, endpoint, p256dh: "browser-public-key", auth: "browser-auth-secret" },
    });
    await db.follow.createMany({
      data: [
        { followerId: me.id, followeeId: pub.id },
        { followerId: me.id, followeeId: priv.id },
        { followerId: fan.id, followeeId: me.id },
      ],
    });
    const lesson = await db.lesson.findFirstOrThrow({
      where: { exercises: { some: {} } },
      include: { exercises: { take: 1 } },
    });
    const attempt = await db.lessonAttempt.create({
      data: { userId: me.id, lessonId: lesson.id, exerciseIds: [lesson.exercises[0].id] },
    });
    await db.attemptAnswer.create({
      data: { attemptId: attempt.id, exerciseId: lesson.exercises[0].id, correct: false, answer: { typed: "kumusta" } },
    });

    const version = await db.storyVersion.findFirstOrThrow({ where: { status: "APPROVED" } });
    const read = await db.storyAttempt.create({ data: { userId: me.id, versionId: version.id } });
    await db.storyAnswer.create({
      data: { attemptId: read.id, step: 3, answer: { choice: "Two hours" }, correct: true },
    });
    await db.storyProgress.create({
      data: {
        userId: me.id,
        storyId: version.storyId,
        firstCompletedAt: sentAt,
        lastCompletedAt: sentAt,
        bestCorrect: 4,
        bestTotal: 5,
        xpAwarded: 15,
      },
    });

    const data = await buildExport(me.id);
    const text = JSON.stringify(data);

    expect(data.profile).toMatchObject({ email: me.email, username: me.username, name: "me", emailVerified: sentAt });
    // The address a pending change would move to is the learner's data; the link token is not.
    expect(data.profile.pendingEmailChange).toEqual({ email: "pending@test.local", expiresAt: pendingUntil });
    expect(text).not.toMatch(/stored-verifier-hash|sessionVersion/);
    expect(data.settings).toMatchObject({ theme: "dark", dailyGoalXp: 20, soundEffects: true, reminderTime: "07:30" });
    expect(data.reminders.lastReminderAt).toEqual(sentAt);
    expect(data.reminders.devices).toEqual([
      { endpoint, createdAt: expect.any(Date), lastSuccessAt: null, failureCount: 0 },
    ]);
    // The browser's encryption keys are a secret between it and the push service, like the password hash.
    expect(text).not.toContain("browser-auth-secret");
    expect(data.lessonAttempts[0].answers[0]).toMatchObject({ correct: false, answer: { typed: "kumusta" } });
    const story = await db.story.findUniqueOrThrow({ where: { id: version.storyId } });
    expect(data.storyProgress).toEqual([
      expect.objectContaining({ story: story.slug, bestCorrect: 4, bestTotal: 5, xpAwarded: 15, timesCompleted: 1 }),
    ]);
    expect(data.storyAttempts[0]).toMatchObject({
      story: story.slug,
      answers: [{ step: 3, answer: { choice: "Two hours" }, correct: true }],
    });
    expect(data.following.people.map((p) => p.username)).toEqual([pub.username]);
    expect(data.following.notListed).toBe(1);
    expect(data.followers.people.map((p) => p.username)).toEqual([fan.username]);
    expect(text).not.toContain("secret-hash");
    expect(text).not.toContain("passwordHash");
    // Other people's emails never appear, and a private profile is counted but not named.
    for (const other of [pub, priv, fan]) expect(text).not.toContain(other.email);
    expect(text).not.toContain(priv.username!);
  });

  it("contains nothing of another learner's", async () => {
    const [a, b] = [await newUser("a"), await newUser("b")];
    await db.xpEvent.create({ data: { userId: b.id, amount: 77, reason: "only-b" } });
    await db.gemTransaction.create({
      data: { userId: b.id, amount: 1, reason: "LESSON", sourceKey: `k${uniq()}`, day: "2026-12-01", balanceAfter: 1 },
    });
    const data = await buildExport(a.id);
    expect(data.xpEvents).toEqual([]);
    expect(data.gemTransactions).toEqual([]);
    expect(JSON.stringify(data)).not.toContain(b.email);
    expect(data.profile.id).toBe(a.id);
  });
});
