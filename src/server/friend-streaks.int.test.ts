/**
 * Integration tests for friend streaks: only mutual friends can start one, an invite is accepted by the other
 * friend, the cap of five, the shared count settled from both friends' goal days in their own timezones, and
 * the ways a streak ends (a missed day, either friend ending it, an unfollow, a deleted account). Each test
 * makes its own learners and passes an explicit `now`.
 */
import { afterAll, describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import { MAX_FRIEND_STREAKS } from "@/lib/game/friend-streak";
import { RATE_LIMITS } from "@/lib/rate-limit";
import { deleteAccount } from "./account";
import { buildExport } from "./export";
import {
  endFriendStreak,
  friendStreakWith,
  getFriendStreaks,
  getProfileFriendStreaks,
  inviteFriendStreak,
  respondToFriendStreak,
} from "./friend-streaks";
import { unfollowUser } from "./social";

/** 12:00 on 1 January 2027 in Manila (UTC+8), 20:00 on 31 December 2026 in Los Angeles (UTC-8). */
const NOW = new Date("2027-01-01T04:00:00Z");
const day = (offset: number, from = NOW) => new Date(from.getTime() + offset * 86_400_000);

let n = 0;
async function makeUser(prefix: string, extra: Record<string, unknown> = {}) {
  const tag = `${prefix}${Date.now().toString(36).slice(-5)}${n++}`;
  return db.user.create({
    data: {
      email: `${tag}@test.local`,
      name: `Name ${tag}`,
      passwordHash: "x",
      username: tag.toLowerCase(),
      timezone: "Asia/Manila",
      ...extra,
    },
  });
}

type Learner = Awaited<ReturnType<typeof makeUser>>;

/** Two learners who follow each other. */
async function friends(prefix: string, extraA: Record<string, unknown> = {}, extraB: Record<string, unknown> = {}) {
  const [a, b] = [await makeUser(`${prefix}a`, extraA), await makeUser(`${prefix}b`, extraB)];
  await db.follow.createMany({
    data: [
      { followerId: a.id, followeeId: b.id },
      { followerId: b.id, followeeId: a.id },
    ],
  });
  return [a, b] as const;
}

/** Make `other` follow `user` back (and the reverse), for the cap tests. */
async function befriend(user: Learner, other: Learner) {
  await db.follow.createMany({
    data: [
      { followerId: user.id, followeeId: other.id },
      { followerId: other.id, followeeId: user.id },
    ],
    skipDuplicates: true,
  });
}

/** A started streak between `a` and `b`, as of `now`. */
async function started(a: Learner, b: Learner, now = NOW) {
  expect(await inviteFriendStreak(a.id, b.username!, now)).toEqual({ ok: true, status: "invited" });
  const invite = (await getFriendStreaks(b.id, now)).incoming[0]!;
  expect(await respondToFriendStreak(b.id, invite.id, true, now)).toEqual({ ok: true });
  return invite.id;
}

/** Record that `user` reached their daily goal on local `days`. */
const goalDays = (user: Learner, days: string[]) =>
  db.dailyActivity.createMany({
    data: days.map((d) => ({ userId: user.id, day: d, xp: 30, lessons: 2, goalMet: true })),
  });

afterAll(() => db.$disconnect());

describe("invites", () => {
  it("need a mutual follow", async () => {
    const [a, b] = [await makeUser("oa"), await makeUser("ob")];
    await db.follow.create({ data: { followerId: a.id, followeeId: b.id } });
    expect(await inviteFriendStreak(a.id, b.username!, NOW)).toEqual({
      ok: false,
      error: "You can start a friend streak only with someone you follow who follows you back.",
    });
  });

  it("refuse yourself, an unknown learner and a private profile", async () => {
    const [a, b] = await friends("pr", {}, { profilePrivate: true });
    expect(await inviteFriendStreak(a.id, a.username!, NOW)).toMatchObject({ ok: false });
    expect(await inviteFriendStreak(a.id, "nobody_here_at_all", NOW)).toMatchObject({ ok: false });
    expect(await inviteFriendStreak(a.id, b.username!, NOW)).toEqual({ ok: false, error: "This profile is private." });
  });

  it("are accepted by the other friend only, starting on the earlier of their two local days", async () => {
    const [a, b] = await friends("ac", {}, { timezone: "America/Los_Angeles" });
    expect(await inviteFriendStreak(a.id, b.username!, NOW)).toEqual({ ok: true, status: "invited" });
    expect(await inviteFriendStreak(a.id, b.username!, NOW)).toMatchObject({ ok: false });
    const sent = await getFriendStreaks(a.id, NOW);
    expect(sent.outgoing).toEqual([expect.objectContaining({ person: expect.objectContaining({ userId: b.id }) })]);
    // The inviter can't accept their own invite.
    expect(await respondToFriendStreak(a.id, sent.outgoing[0]!.id, true, NOW)).toMatchObject({ ok: false });

    const invite = (await getFriendStreaks(b.id, NOW)).incoming[0]!;
    expect(await respondToFriendStreak(b.id, invite.id, true, NOW)).toEqual({ ok: true });
    const row = await db.friendStreak.findUniqueOrThrow({ where: { id: invite.id } });
    // Manila is on 1 January, Los Angeles still on 31 December.
    expect(row).toMatchObject({ status: "ACTIVE", startDay: "2026-12-31", length: 0, lastDay: null });
    expect(await friendStreakWith(a.id, b.id)).toMatchObject({ mutual: true, streak: { status: "ACTIVE" } });
  });

  it("accept an invite the other friend already sent instead of sending a second", async () => {
    const [a, b] = await friends("cr");
    await inviteFriendStreak(a.id, b.username!, NOW);
    expect(await inviteFriendStreak(b.id, a.username!, NOW)).toEqual({ ok: true, status: "active" });
    expect(await db.friendStreak.count({ where: { userAId: { in: [a.id, b.id] }, status: "ACTIVE" } })).toBe(1);
  });

  it("can be declined or cancelled, which leaves nothing behind", async () => {
    const [a, b] = await friends("de");
    await inviteFriendStreak(a.id, b.username!, NOW);
    const invite = (await getFriendStreaks(b.id, NOW)).incoming[0]!;
    expect(await respondToFriendStreak(b.id, invite.id, false, NOW)).toEqual({ ok: true });
    expect(await db.friendStreak.count({ where: { id: invite.id } })).toBe(0);

    await inviteFriendStreak(a.id, b.username!, NOW);
    const again = (await getFriendStreaks(a.id, NOW)).outgoing[0]!;
    expect(await endFriendStreak(a.id, again.id)).toEqual({ ok: true });
    expect(await db.friendStreak.count({ where: { id: again.id } })).toBe(0);
  });

  it("cap a learner at five streaks, counting invites they sent but not ones they received", async () => {
    const me = await makeUser("cap");
    const others = await Promise.all(Array.from({ length: MAX_FRIEND_STREAKS + 2 }, () => makeUser("cao")));
    for (const o of others) await befriend(me, o);
    for (const o of others.slice(0, MAX_FRIEND_STREAKS))
      expect(await inviteFriendStreak(me.id, o.username!, NOW)).toMatchObject({ ok: true });
    const sixth = others[MAX_FRIEND_STREAKS]!;
    expect(await inviteFriendStreak(me.id, sixth.username!, NOW)).toEqual({
      ok: false,
      error: `You can have up to ${MAX_FRIEND_STREAKS} friend streaks, counting invites you’ve sent.`,
    });
    // An invite to a full learner can be sent, but they can't accept it until a slot frees.
    expect(await inviteFriendStreak(sixth.id, me.username!, NOW)).toEqual({ ok: true, status: "invited" });
    const incoming = (await getFriendStreaks(me.id, NOW)).incoming.find((i) => i.person.userId === sixth.id)!;
    expect(await respondToFriendStreak(me.id, incoming.id, true, NOW)).toMatchObject({ ok: false });
    expect((await getFriendStreaks(me.id, NOW)).slotsFree).toBe(0);
  });

  it("are rate-limited", async () => {
    const [a, b] = await friends("rl");
    for (let i = 0; i < RATE_LIMITS.friendStreakInvite.limit; i++) {
      const out = await inviteFriendStreak(a.id, b.username!, NOW);
      if (out.ok) await db.friendStreak.deleteMany({ where: { invitedById: a.id } });
    }
    expect(await inviteFriendStreak(a.id, b.username!, NOW)).toMatchObject({
      ok: false,
      error: expect.stringContaining("Too many"),
    });
  });
});

describe("the shared count", () => {
  it("grows by one for each day both friends reach their goal, each on their own calendar", async () => {
    const [a, b] = await friends("gr", {}, { timezone: "America/Los_Angeles" });
    const id = await started(a, b);
    // Manila (a) reached its goal on 31 December and 1 January; Los Angeles (b) on its 31 December.
    await goalDays(a, ["2026-12-31", "2027-01-01"]);
    await goalDays(b, ["2026-12-31"]);
    const view = (await getFriendStreaks(a.id, NOW)).active.find((s) => s.id === id)!;
    // 31 December counts; 1 January waits for b, whose 1 January hasn't begun.
    expect(view).toMatchObject({ length: 1, day: "2027-01-01", youDone: true, friendDone: false });
    expect(view.friend).toMatchObject({ userId: b.id, username: b.username });
  });

  it("ends the streak when a day passes without both goals", async () => {
    const [a, b] = await friends("en");
    const id = await started(a, b);
    await goalDays(a, ["2027-01-01", "2027-01-02"]);
    await goalDays(b, ["2027-01-01"]);
    expect((await getFriendStreaks(a.id, day(1))).active.find((s) => s.id === id)).toMatchObject({ length: 1 });
    // On 3 January b's 2 January is over without the goal.
    expect((await getFriendStreaks(a.id, day(2))).active.find((s) => s.id === id)).toBeUndefined();
    expect(await db.friendStreak.count({ where: { id } })).toBe(0);
  });

  it("is not protected by a streak freeze", async () => {
    const [a, b] = await friends("fz", {}, { streakFreezes: 2 });
    const id = await started(a, b);
    await goalDays(a, ["2027-01-01", "2027-01-02"]);
    await goalDays(b, ["2027-01-01"]);
    await db.streakFreezeUse.create({ data: { userId: b.id, day: "2027-01-02" } });
    expect((await getFriendStreaks(b.id, day(2))).active.find((s) => s.id === id)).toBeUndefined();
  });
});

describe("ending", () => {
  it("either friend can end it", async () => {
    const [a, b] = await friends("ef");
    const id = await started(a, b);
    expect(await endFriendStreak(b.id, id)).toEqual({ ok: true });
    expect(await db.friendStreak.count({ where: { id } })).toBe(0);
  });

  it("a learner outside the pair can't end it", async () => {
    const [a, b] = await friends("eo");
    const stranger = await makeUser("eos");
    const id = await started(a, b);
    await endFriendStreak(stranger.id, id);
    expect(await db.friendStreak.count({ where: { id } })).toBe(1);
  });

  it("unfollowing either way ends it", async () => {
    const [a, b] = await friends("uf");
    const id = await started(a, b);
    await unfollowUser(b.id, a.username!);
    expect(await db.friendStreak.count({ where: { id } })).toBe(0);
  });

  it("deleting either account ends it", async () => {
    const [a, b] = await friends("da");
    const id = await started(a, b);
    await deleteAccount(a);
    expect(await db.friendStreak.count({ where: { id } })).toBe(0);
  });
});

describe("profiles and export", () => {
  it("show a learner's friend streaks, leaving out a private friend except to the pair", async () => {
    const owner = await makeUser("po");
    const [open, hidden, stranger] = [await makeUser("pp"), await makeUser("ph"), await makeUser("ps")];
    await befriend(owner, open);
    await befriend(owner, hidden);
    await started(owner, open);
    await started(owner, hidden);
    await db.user.update({ where: { id: hidden.id }, data: { profilePrivate: true } });

    const ids = (rows: { friend: { userId: string } }[]) => rows.map((r) => r.friend.userId).sort();
    expect(ids(await getProfileFriendStreaks(stranger.id, owner.id, NOW))).toEqual([open.id]);
    expect(ids(await getProfileFriendStreaks(owner.id, owner.id, NOW))).toEqual([open.id, hidden.id].sort());
    expect(ids(await getProfileFriendStreaks(hidden.id, owner.id, NOW))).toEqual([open.id, hidden.id].sort());
  });

  it("are computed in memory for a profile view, which never writes", async () => {
    const [a, b] = await friends("pv");
    const stranger = await makeUser("pvs");
    const id = await started(a, b);
    await goalDays(a, ["2027-01-01"]);
    await goalDays(b, ["2027-01-01"]);
    // The shared day shows as counted, but the stored row is untouched.
    expect(await getProfileFriendStreaks(stranger.id, a.id, day(1))).toEqual([
      expect.objectContaining({ length: 1, friend: expect.objectContaining({ userId: b.id }) }),
    ]);
    expect(await db.friendStreak.findUniqueOrThrow({ where: { id } })).toMatchObject({ length: 0, lastDay: null });
    // On 3 January the streak has ended (2 January missed): hidden on the profile, still stored until a member looks.
    expect(await getProfileFriendStreaks(stranger.id, a.id, day(2))).toEqual([]);
    expect(await db.friendStreak.count({ where: { id } })).toBe(1);
    expect((await getFriendStreaks(a.id, day(2))).active).toEqual([]);
    expect(await db.friendStreak.count({ where: { id } })).toBe(0);
  });

  it("are settled before an invite counts slots, so a streak that ended frees its slot", async () => {
    const me = await makeUser("sl");
    const others = await Promise.all(Array.from({ length: MAX_FRIEND_STREAKS + 1 }, () => makeUser("slo")));
    for (const o of others) await befriend(me, o);
    for (const o of others.slice(0, MAX_FRIEND_STREAKS)) await started(me, o);
    // The first streak counted 1 January, then nobody reached 2 January: ended, but nobody has looked yet.
    await goalDays(me, ["2027-01-01"]);
    await goalDays(others[0]!, ["2027-01-01"]);
    await db.friendStreak.updateMany({
      where: { OR: [{ userAId: others[0]!.id }, { userBId: others[0]!.id }] },
      data: { length: 1, lastDay: "2027-01-01" },
    });
    expect(await inviteFriendStreak(me.id, others[MAX_FRIEND_STREAKS]!.username!, day(2))).toEqual({
      ok: true,
      status: "invited",
    });
  });

  it("are in the data export, naming only public friends", async () => {
    const [a, b] = await friends("ex", {}, { profilePrivate: false });
    await started(a, b);
    await db.monthlyBadge.create({ data: { userId: a.id, month: "2026-12", challengeKey: "monthly_quests" } });
    const data = await buildExport(a.id);
    expect(data.friendStreaks).toEqual([
      expect.objectContaining({ friend: { username: b.username, name: b.name }, status: "ACTIVE", invitedByMe: true }),
    ]);
    expect(data.monthlyBadges).toEqual([expect.objectContaining({ month: "2026-12", challengeKey: "monthly_quests" })]);
  });
});
