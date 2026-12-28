/**
 * Integration tests for friends: follow idempotency and the self-follow refusal, what a private profile
 * hides, that search returns only public fields, the friends leaderboard and feed, and the Friendly
 * achievement. Each test makes its own learners, so tests share nothing.
 */
import { afterAll, describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import { validateUsername } from "@/lib/social/username";
import { RATE_LIMITS } from "@/lib/rate-limit";
import {
  checkUsernameChange,
  followUser,
  isUsernameTaken,
  getFeed,
  getFriendsBoard,
  getProfile,
  listConnections,
  pickAvailableUsername,
  reportProfile,
  searchLearners,
  unfollowUser,
} from "./social";

let n = 0;
/** A learner with a unique username (`prefix` + counter + run id) so searches by prefix find only this test's people. */
async function makeUser(prefix: string, extra: Record<string, unknown> = {}) {
  const tag = `${prefix}${Date.now().toString(36).slice(-5)}${n++}`;
  return db.user.create({
    data: { email: `${tag}@test.local`, name: `Name ${tag}`, passwordHash: "x", username: tag.toLowerCase(), ...extra },
  });
}

afterAll(() => db.$disconnect());

describe("follow", () => {
  it("is idempotent: following twice leaves one row", async () => {
    const [a, b] = [await makeUser("fa"), await makeUser("fb")];
    expect(await followUser(a.id, b.username!)).toEqual({ ok: true, following: true });
    expect(await followUser(a.id, b.username!)).toEqual({ ok: true, following: true });
    expect(await db.follow.count({ where: { followerId: a.id, followeeId: b.id } })).toBe(1);
  });

  it("refuses to follow yourself, in code and in the database", async () => {
    const a = await makeUser("fs");
    expect(await followUser(a.id, a.username!)).toEqual({ ok: false, error: "You can’t follow yourself." });
    await expect(db.follow.create({ data: { followerId: a.id, followeeId: a.id } })).rejects.toThrow();
  });

  it("matches the username in any case and refuses an unknown one", async () => {
    const [a, b] = [await makeUser("fc"), await makeUser("fd")];
    expect(await followUser(a.id, `@${b.username!.toUpperCase()}`)).toMatchObject({ ok: true });
    expect(await followUser(a.id, "no_such_learner_x")).toMatchObject({ ok: false });
  });

  it("refuses a private profile", async () => {
    const [a, b] = [await makeUser("fe"), await makeUser("ff", { profilePrivate: true })];
    expect(await followUser(a.id, b.username!)).toEqual({ ok: false, error: "This profile is private." });
    expect(await db.follow.count({ where: { followeeId: b.id } })).toBe(0);
  });

  it("unfollows idempotently, even a profile that has since gone private", async () => {
    const [a, b] = [await makeUser("fg"), await makeUser("fh")];
    await followUser(a.id, b.username!);
    await db.user.update({ where: { id: b.id }, data: { profilePrivate: true } });
    expect(await unfollowUser(a.id, b.username!)).toEqual({ ok: true, following: false });
    expect(await unfollowUser(a.id, b.username!)).toEqual({ ok: true, following: false });
    expect(await db.follow.count({ where: { followerId: a.id } })).toBe(0);
  });

  it("is rate-limited per learner", async () => {
    const [a, b] = [await makeUser("fl"), await makeUser("fm")];
    for (let i = 0; i < RATE_LIMITS.follow.limit; i++) await unfollowUser(a.id, b.username!);
    const over = await followUser(a.id, b.username!);
    expect(over).toMatchObject({ ok: false });
    expect(over.ok ? "" : over.error).toMatch(/Too many attempts/);
    expect(await db.follow.count({ where: { followerId: a.id } })).toBe(0);
  });

  it("unlocks and pays Friendly at the first follow, once", async () => {
    const [a, b, c] = [await makeUser("fn"), await makeUser("fo"), await makeUser("fp")];
    await followUser(a.id, b.username!);
    await followUser(a.id, c.username!);
    const unlocks = await db.achievementUnlock.findMany({ where: { userId: a.id, achievementKey: "friendly" } });
    expect(unlocks.map((u) => u.tier)).toEqual([1]);
    const gems = await db.gemTransaction.findMany({ where: { userId: a.id, sourceKey: "achievement:friendly:1" } });
    expect(gems).toHaveLength(1);
    expect((await db.user.findUniqueOrThrow({ where: { id: a.id } })).gems).toBe(5);
  });
});

describe("private profiles", () => {
  it("show a private profile's name and username but none of its stats to others", async () => {
    const [viewer, owner] = [await makeUser("pa"), await makeUser("pb", { profilePrivate: true, totalXp: 999 })];
    const seen = await getProfile(viewer.id, owner.username!);
    expect(seen).toMatchObject({
      isPrivate: true,
      stats: null,
      person: { name: owner.name, username: owner.username },
    });
    expect(JSON.stringify(seen)).not.toContain("999");
    expect(JSON.stringify(seen)).not.toContain(owner.email);
  });

  it("show the owner everything", async () => {
    const owner = await makeUser("pc", { profilePrivate: true, totalXp: 999 });
    expect((await getProfile(owner.id, owner.username!))?.stats?.totalXp).toBe(999);
  });

  it("show a public profile's stats, counts and achievements, and never private fields", async () => {
    const [viewer, owner, fan] = [await makeUser("pd"), await makeUser("pe", { totalXp: 120 }), await makeUser("pf")];
    await db.achievementUnlock.create({ data: { userId: owner.id, achievementKey: "sage", tier: 1 } });
    await followUser(fan.id, owner.username!);
    await followUser(viewer.id, owner.username!);
    const profile = await getProfile(viewer.id, owner.username!.toUpperCase());
    expect(profile).toMatchObject({ viewerFollows: true, isMe: false, isPrivate: false });
    expect(profile?.stats).toMatchObject({ totalXp: 120, followers: 2, following: 0, leagueName: "Bronze" });
    expect(profile?.stats?.achievements).toEqual([{ key: "sage", title: "Sage", tier: 1, tiers: 5 }]);
    const json = JSON.stringify(profile);
    for (const secret of [owner.email, owner.timezone, "passwordHash"]) expect(json).not.toContain(secret);
  });

  it("leave the owner out of other people's counts and lists, but the owner's own follows stay", async () => {
    const [target, pub, priv] = [await makeUser("pg"), await makeUser("ph"), await makeUser("pi")];
    await followUser(pub.id, target.username!);
    await followUser(priv.id, target.username!);
    await db.user.update({ where: { id: priv.id }, data: { profilePrivate: true } });
    const profile = await getProfile(pub.id, target.username!);
    expect(profile?.stats?.followers).toBe(1);
    const list = await listConnections(pub.id, target.username!, "followers");
    expect(list && "page" in list && list.page.rows.map((r) => r.username)).toEqual([pub.username]);
    expect(await listConnections(pub.id, priv.username!, "following")).toBeNull();
  });

  it("meters other people's lists, never your own", async () => {
    const [viewer, other] = [await makeUser("cn"), await makeUser("co")];
    for (let i = 0; i < RATE_LIMITS.connections.limit; i++)
      await listConnections(viewer.id, other.username!, "followers");
    expect(await listConnections(viewer.id, other.username!, "followers")).toMatchObject({
      limited: expect.stringMatching(/Too many attempts/),
    });
    expect(await listConnections(viewer.id, viewer.username!, "following")).toMatchObject({ isMe: true });
  });

  it("stops paging at the cap", async () => {
    const tag = `cp${Date.now().toString(36).slice(-5)}`;
    const viewer = await makeUser(`${tag}v`);
    const target = await makeUser(`${tag}t`);
    const rows = Array.from({ length: 110 }, (_, i) => ({
      email: `${tag}${i}@t.local`,
      name: "P",
      passwordHash: "x",
      username: `${tag}x${i}`,
    }));
    await db.user.createMany({ data: rows });
    const ids = (await db.user.findMany({ where: { username: { startsWith: `${tag}x` } }, select: { id: true } })).map(
      (u) => u.id,
    );
    await db.follow.createMany({ data: ids.map((followerId) => ({ followerId, followeeId: target.id })) });
    const deep = await listConnections(viewer.id, target.username!, "followers", 99);
    expect(deep && "page" in deep && [deep.page.rows.length, deep.page.hasMore]).toEqual([20, false]);
    const search = await searchLearners(viewer.id, `${tag}x`, 99);
    expect(search.ok && [search.page.rows.length, search.page.hasMore]).toEqual([20, false]);
  });

  it("returns null for an unknown username", async () => {
    expect(await getProfile((await makeUser("pj")).id, "nobody_here_x")).toBeNull();
  });
});

describe("search", () => {
  it("finds public learners by username or name prefix, case-insensitively, and returns only public fields", async () => {
    const [viewer, found] = [await makeUser("sa"), await makeUser("sb")];
    const res = await searchLearners(viewer.id, found.username!.slice(0, 6).toUpperCase());
    expect(res.ok).toBe(true);
    const rows = res.ok ? res.page.rows : [];
    const row = rows.find((r) => r.userId === found.id)!;
    expect(Object.keys(row).sort()).toEqual(["avatarHue", "isMe", "name", "userId", "username", "viewerFollows"]);
    const byName = await searchLearners(viewer.id, `name ${found.username!.slice(0, 5)}`);
    expect(byName.ok && byName.page.rows.some((r) => r.userId === found.id)).toBe(true);
  });

  it("leaves out private profiles, learners without a username, and the viewer", async () => {
    const tag = `zq${Date.now().toString(36).slice(-5)}`;
    const viewer = await makeUser(`${tag}v`);
    await makeUser(`${tag}pub`);
    await makeUser(`${tag}priv`, { profilePrivate: true });
    await db.user.create({ data: { email: `${tag}@test.local`, name: `${tag} nameless`, passwordHash: "x" } });
    const res = await searchLearners(viewer.id, tag);
    const names = res.ok ? res.page.rows.map((r) => r.username) : [];
    expect(names).toHaveLength(1);
    expect(names[0]).toContain(`${tag}pub`);
  });

  it("marks who the viewer already follows", async () => {
    const [viewer, other] = [await makeUser("sc"), await makeUser("sd")];
    await followUser(viewer.id, other.username!);
    const res = await searchLearners(viewer.id, other.username!);
    expect(res.ok && res.page.rows[0]).toMatchObject({ userId: other.id, viewerFollows: true });
  });

  it("treats % and _ in the search as plain characters", async () => {
    const viewer = await makeUser("se");
    await makeUser("sf");
    const res = await searchLearners(viewer.id, "s%");
    expect(res.ok && res.page.rows).toEqual([]);
    const under = await searchLearners(viewer.id, "s_");
    expect(under.ok && under.page.rows).toEqual([]);
  });

  it("pages results", async () => {
    const tag = `pg${Date.now().toString(36).slice(-5)}`;
    const viewer = await makeUser(`${tag}v`);
    for (let i = 0; i < 22; i++)
      await db.user.create({
        data: {
          email: `${tag}${i}@t.local`,
          name: "P",
          passwordHash: "x",
          username: `${tag}x${String(i).padStart(2, "0")}`,
        },
      });
    const first = await searchLearners(viewer.id, `${tag}x`);
    const second = await searchLearners(viewer.id, `${tag}x`, 1);
    expect(first.ok && [first.page.rows.length, first.page.hasMore]).toEqual([20, true]);
    expect(second.ok && [second.page.rows.length, second.page.hasMore]).toEqual([2, false]);
  });

  it("needs two characters and is rate-limited", async () => {
    const viewer = await makeUser("sg");
    expect(await searchLearners(viewer.id, "a")).toMatchObject({ ok: false });
    for (let i = 0; i < RATE_LIMITS.userSearch.limit; i++) await searchLearners(viewer.id, "ab");
    const over = await searchLearners(viewer.id, "ab");
    expect(over.ok ? "" : over.error).toMatch(/Too many attempts/);
  });
});

describe("friends leaderboard", () => {
  const earn = (userId: string, amount: number, at = new Date()) =>
    db.xpEvent.create({ data: { userId, amount, reason: "lesson", createdAt: at } });

  it("ranks the viewer and the public people they follow by this week's XP", async () => {
    const now = new Date();
    const [me, a, b, stranger, hidden] = [
      await makeUser("la"),
      await makeUser("lb"),
      await makeUser("lc"),
      await makeUser("ld"),
      await makeUser("le"),
    ];
    for (const f of [a, b, hidden]) await db.follow.create({ data: { followerId: me.id, followeeId: f.id } });
    await db.user.update({ where: { id: hidden.id }, data: { profilePrivate: true } });
    await earn(me.id, 30, now);
    await earn(a.id, 50, now);
    await earn(b.id, 10, now);
    await earn(stranger.id, 999, now);
    await earn(hidden.id, 500, now);

    const board = await getFriendsBoard(me.id, now);
    expect(board.rows.map((r) => [r.userId, r.rank, r.xp])).toEqual([
      [a.id, 1, 50],
      [me.id, 2, 30],
      [b.id, 3, 10],
    ]);
    expect(board.rows.find((r) => r.isMe)?.userId).toBe(me.id);
  });

  it("shows a learner with no friends and no XP alone at 0", async () => {
    const me = await makeUser("lf");
    const board = await getFriendsBoard(me.id);
    expect(board.rows).toMatchObject([{ userId: me.id, rank: 1, xp: 0, isMe: true }]);
  });

  it("counts only XP inside the league week", async () => {
    const now = new Date();
    const [me, a] = [await makeUser("lg"), await makeUser("lh")];
    await db.follow.create({ data: { followerId: me.id, followeeId: a.id } });
    await earn(a.id, 40, new Date(now.getTime() - 8 * 86_400_000));
    const board = await getFriendsBoard(me.id, now);
    expect(board.rows.find((r) => r.userId === a.id)?.xp).toBe(0);
  });
});

describe("feed", () => {
  it("lists recent achievements and promotions of public follows, newest first", async () => {
    const now = new Date();
    const [me, a, b, priv] = [
      await makeUser("ea"),
      await makeUser("eb"),
      await makeUser("ec"),
      await makeUser("ed", { profilePrivate: true }),
    ];
    for (const f of [a, b, priv]) await db.follow.create({ data: { followerId: me.id, followeeId: f.id } });
    const ago = (h: number) => new Date(now.getTime() - h * 3_600_000);
    await db.achievementUnlock.create({
      data: { userId: a.id, achievementKey: "wildfire", tier: 2, unlockedAt: ago(5) },
    });
    await db.achievementUnlock.create({
      data: { userId: priv.id, achievementKey: "sage", tier: 1, unlockedAt: ago(1) },
    });
    await db.achievementUnlock.create({
      data: { userId: a.id, achievementKey: "sage", tier: 1, unlockedAt: ago(24 * 20) },
    });
    const cohort = await db.leagueCohort.create({ data: { week: "2031-01-06", tier: 0, size: 1, settledAt: ago(2) } });
    await db.leagueResult.create({
      data: {
        userId: b.id,
        week: "2031-01-06",
        cohortId: cohort.id,
        fromTier: 0,
        toTier: 1,
        rank: 1,
        cohortSize: 1,
        xp: 50,
        outcome: "promoted",
        settledAt: ago(2),
      },
    });

    const feed = await getFeed(me.id, now);
    expect(feed.map((f) => [f.person.userId, f.text])).toEqual([
      [b.id, "was promoted to the Silver league"],
      [a.id, "reached a 7-day streak"],
    ]);
  });

  it("is empty when following nobody", async () => {
    expect(await getFeed((await makeUser("ee")).id)).toEqual([]);
  });
});

describe("usernames and reports", () => {
  it("picks a handle nobody holds, from the name", async () => {
    const handle = await pickAvailableUsername("Maria Clara");
    expect(handle).toMatch(/^mariaclara\d{4}$/);
    expect(await db.user.findUnique({ where: { username: handle } })).toBeNull();
  });

  it("allows keeping the current handle without spending the change allowance", async () => {
    const u = await makeUser("ua");
    for (let i = 0; i < RATE_LIMITS.usernameChange.limit + 2; i++)
      expect(await checkUsernameChange(u.id, u.username, u.username!)).toMatchObject({ ok: true });
  });

  it("lets a learner keep a handle today's rules would refuse, so other settings still save", async () => {
    const u = await makeUser("ud", { username: `gago_${Date.now().toString(36).slice(-5)}` });
    expect(await checkUsernameChange(u.id, u.username, u.username!)).toEqual({ ok: true, username: u.username });
  });

  it("reports a taken handle without spending the change allowance", async () => {
    const [u, other] = [await makeUser("ue"), await makeUser("uf")];
    for (let i = 0; i < RATE_LIMITS.usernameChange.limit + 2; i++)
      expect(await checkUsernameChange(u.id, u.username, other.username!)).toMatchObject({
        ok: false,
        error: expect.stringMatching(/taken/),
      });
    expect(await checkUsernameChange(u.id, u.username, `free_${Date.now().toString(36).slice(-6)}`)).toMatchObject({
      ok: true,
    });
  });

  it("always generates a handle that passes validation", async () => {
    for (const name of ["Josh", "Naz", "Ash"])
      expect(validateUsername(await pickAvailableUsername(name)).ok).toBe(true);
  });

  it("rate-limits real changes and rejects invalid or reserved handles without spending the allowance", async () => {
    const u = await makeUser("ub");
    expect(await checkUsernameChange(u.id, u.username, "Admin")).toMatchObject({ ok: false });
    for (let i = 0; i < RATE_LIMITS.usernameChange.limit; i++)
      expect(await checkUsernameChange(u.id, u.username, `fresh_name_${i}`)).toMatchObject({ ok: true });
    expect(await checkUsernameChange(u.id, u.username, "one_too_many")).toMatchObject({ ok: false });
  });

  it("recognises the unique-index error on a taken username, and not one on the email", async () => {
    const u = await makeUser("uc");
    const taken = await db.user
      .create({ data: { email: `other-${u.email}`, name: "X", passwordHash: "x", username: u.username } })
      .catch((e: unknown) => e);
    expect(isUsernameTaken(taken)).toBe(true);
    const dupEmail = await db.user
      .create({ data: { email: u.email, name: "X", passwordHash: "x", username: `${u.username}z` } })
      .catch((e: unknown) => e);
    expect(dupEmail).toBeInstanceOf(Error);
    expect(isUsernameTaken(dupEmail)).toBe(false);
  });

  it("stores one report per reporter and profile, updating its reason", async () => {
    const [a, b] = [await makeUser("ra"), await makeUser("rb")];
    expect(await reportProfile(a.id, b.username!, "Something else")).toEqual({ ok: true });
    expect(await reportProfile(a.id, b.username!, "Offensive name or username")).toEqual({ ok: true });
    const rows = await db.profileReport.findMany({ where: { reportedId: b.id } });
    expect(rows).toMatchObject([{ reporterId: a.id, reason: "Offensive name or username" }]);
  });

  it("refuses to report yourself, an unknown learner or an unlisted reason", async () => {
    const a = await makeUser("rc");
    expect(await reportProfile(a.id, a.username!, "Something else")).toMatchObject({ ok: false });
    expect(await reportProfile(a.id, "nobody_here_x", "Something else")).toMatchObject({ ok: false });
    expect(await reportProfile(a.id, a.username!, "because")).toMatchObject({ ok: false });
  });
});
