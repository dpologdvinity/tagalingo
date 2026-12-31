/**
 * Friends and public profiles on the server: the follow graph, search, public profile reads, the friends
 * leaderboard and activity feed, username changes and profile reports. The rules (username format, abuse
 * list, feed ordering) are pure and live in `lib/social`.
 *
 * Privacy in one place. A learner with `profilePrivate` shows only their name and username to others, and
 * every list built here (search, followers, following, friends board, feed) leaves them out; their own
 * views of themselves are unaffected. Nothing but the fields in `PERSON_SELECT` ever leaves this file for
 * another learner: never the email, timezone, goal, hearts or gems.
 *
 * Writes are rate-limited per learner through the shared Postgres limiter, idempotent (a repeated follow
 * is a no-op) and refuse a self-follow in code and in the database (a CHECK constraint).
 */
import "server-only";
import { randomInt } from "node:crypto";
import { db } from "@/lib/db";
import { Prisma } from "@/generated/prisma/client";
import { ACHIEVEMENTS } from "@/lib/game/achievements";
import { rankMembers, tierName, weekKey, weekKeyEnd, weekKeyStart } from "@/lib/game/league";
import { dayKey, visibleStreak } from "@/lib/game/streak";
import {
  RATE_LIMITS,
  connectionsKey,
  followKey,
  limitMessage,
  profileReportKey,
  userSearchKey,
  usernameChangeKey,
} from "@/lib/rate-limit";
import { REPORT_REASONS } from "@/lib/social/reasons";
import { FEED_DAYS, buildFeed, type FeedEvent } from "@/lib/social/feed";
import { normalizeUsername, suggestUsername, validateUsername } from "@/lib/social/username";
import { syncAchievementsInTx } from "./achievements";
import { endFriendStreakBetween } from "./friend-streaks";
import { lockLearner } from "./lock";
import { consume } from "./rate-limit-db";
import { weeklyXp } from "./league";

/** Rows per page of search results and follower lists. */
export const PAGE_SIZE = 20;
/** Most people the friends board and feed read, newest follows first, so their queries stay bounded. */
const MAX_FRIENDS_READ = 200;
/** Rows the friends leaderboard shows before the viewer's own row is added below them. */
const BOARD_ROWS = 30;
export const MIN_SEARCH_CHARS = 2;
/** Deepest page of search results and follower lists (0-based): at most 100 people per term or list, so the graph cannot be crawled. */
export const MAX_PAGE = 4;

/** A 0-based page number clamped to `0..MAX_PAGE`. */
export const clampPage = (page: number): number => Math.min(MAX_PAGE, Math.max(0, Math.trunc(page) || 0));

/** The only user columns another learner may ever see. */
const PERSON_SELECT = { id: true, name: true, username: true, avatarHue: true } as const;

/** A learner as shown in a list: public fields only. */
export type Person = { userId: string; name: string; username: string; avatarHue: number };
export type PersonRow = Person & { isMe: boolean; viewerFollows: boolean };
export type Page<T> = { rows: T[]; hasMore: boolean };

type PersonRecord = { id: string; name: string; username: string | null; avatarHue: number };

const toPerson = (u: PersonRecord & { username: string }): Person => ({
  userId: u.id,
  name: u.name,
  username: u.username,
  avatarHue: u.avatarHue,
});

/** Which of `ids` the viewer follows. */
async function followedAmong(viewerId: string, ids: string[]): Promise<Set<string>> {
  if (ids.length === 0) return new Set();
  const rows = await db.follow.findMany({
    where: { followerId: viewerId, followeeId: { in: ids } },
    select: { followeeId: true },
  });
  return new Set(rows.map((r) => r.followeeId));
}

/** Attach `isMe` and `viewerFollows` to a page of people. */
async function withViewerState(viewerId: string, people: Person[]): Promise<PersonRow[]> {
  const followed = await followedAmong(
    viewerId,
    people.map((p) => p.userId),
  );
  return people.map((p) => ({ ...p, isMe: p.userId === viewerId, viewerFollows: followed.has(p.userId) }));
}

/** Rows visible to others: a username, and not private. */
const publicOnly = { username: { not: null }, profilePrivate: false } as const;

/** The two query terms from a search box, or null when it is too short to search. */
export function searchTerm(raw: string): string | null {
  const term = raw.trim().replace(/^@/, "");
  return term.length >= MIN_SEARCH_CHARS ? term.slice(0, 40) : null;
}

export type SearchResult = { ok: true; page: Page<PersonRow> } | { ok: false; error: string };

/**
 * Learners whose username or name starts with the search text (case-insensitive), by username. Public
 * profiles only, never the viewer. Counts against the search rate limit; a page is `PAGE_SIZE` rows.
 */
export async function searchLearners(viewerId: string, raw: string, page = 0): Promise<SearchResult> {
  const term = searchTerm(raw);
  if (!term) return { ok: false, error: `Type at least ${MIN_SEARCH_CHARS} characters.` };
  const limit = await consume(userSearchKey(viewerId), RATE_LIMITS.userSearch);
  if (!limit.allowed) return { ok: false, error: limitMessage(limit.retryAfterSeconds) };
  // Raw SQL, because Prisma's startsWith does not escape "%" and "_", and "_" is legal in a username.
  // Both predicates are lower-case prefix matches so the text_pattern_ops indexes on lower(username) and lower(name) serve them.
  const pattern = `${term.replace(/[\\%_]/g, "\\$&")}%`;
  const rows = await db.$queryRaw<{ id: string; name: string; username: string; avatarHue: number }[]>`
    SELECT id, name, username, "avatarHue" FROM "User"
    WHERE username IS NOT NULL AND NOT "profilePrivate" AND id <> ${viewerId}
      AND (lower(username) LIKE ${pattern.toLowerCase()} OR lower(name) LIKE ${pattern.toLowerCase()})
    ORDER BY username ASC, id ASC
    OFFSET ${clampPage(page) * PAGE_SIZE} LIMIT ${PAGE_SIZE + 1}`;
  const people = rows.slice(0, PAGE_SIZE).map(toPerson);
  return {
    ok: true,
    page: {
      rows: await withViewerState(viewerId, people),
      hasMore: rows.length > PAGE_SIZE && clampPage(page) < MAX_PAGE,
    },
  };
}

export type FollowOutcome = { ok: true; following: boolean } | { ok: false; error: string };

/** The target of a follow or report, by username, or a message fit to show (`self` is the one for the viewer's own profile). */
async function findTarget(
  viewerId: string,
  rawUsername: string,
  self: string,
): Promise<{ target: { id: string; profilePrivate: boolean }; error?: undefined } | { error: string }> {
  const username = normalizeUsername(rawUsername);
  const target = username
    ? await db.user.findUnique({ where: { username }, select: { id: true, profilePrivate: true } })
    : null;
  if (!target) return { error: "We couldn’t find that learner." };
  if (target.id === viewerId) return { error: self };
  return { target };
}

/**
 * Follow `rawUsername`. Idempotent: following someone already followed succeeds without a second row.
 * Refuses yourself and private profiles. A new follow may reach a "Friendly" tier, which is recorded and
 * paid straight away; if that fails the follow still stands and the next lesson completion pays it.
 */
export async function followUser(
  viewerId: string,
  rawUsername: string,
  now: Date = new Date(),
): Promise<FollowOutcome> {
  const limit = await consume(followKey(viewerId), RATE_LIMITS.follow);
  if (!limit.allowed) return { ok: false, error: limitMessage(limit.retryAfterSeconds) };
  const found = await findTarget(viewerId, rawUsername, "You can’t follow yourself.");
  if (found.error !== undefined) return { ok: false, error: found.error };
  if (found.target.profilePrivate) return { ok: false, error: "This profile is private." };
  await db.follow.createMany({ data: [{ followerId: viewerId, followeeId: found.target.id }], skipDuplicates: true });
  try {
    await db.$transaction(async (tx) => {
      await lockLearner(tx, viewerId);
      const user = await tx.user.findUniqueOrThrow({
        where: { id: viewerId },
        select: { id: true, gems: true, timezone: true },
      });
      await syncAchievementsInTx(tx, user, now);
    });
  } catch (e) {
    console.error(`friendly achievement sync failed for user ${viewerId}`, e);
  }
  return { ok: true, following: true };
}

/**
 * Stop following `rawUsername`, ending any friend streak or invite between the two. Idempotent; works on private
 * profiles too, so a follow can always be undone.
 */
export async function unfollowUser(viewerId: string, rawUsername: string): Promise<FollowOutcome> {
  const limit = await consume(followKey(viewerId), RATE_LIMITS.follow);
  if (!limit.allowed) return { ok: false, error: limitMessage(limit.retryAfterSeconds) };
  const target = await db.user.findUnique({
    where: { username: normalizeUsername(rawUsername) },
    select: { id: true },
  });
  if (!target) return { ok: false, error: "We couldn’t find that learner." };
  await db.follow.deleteMany({ where: { followerId: viewerId, followeeId: target.id } });
  // A friend streak needs a mutual follow, so an unfollow either way ends it.
  await endFriendStreakBetween(viewerId, target.id);
  return { ok: true, following: false };
}

/** Everything the profile page shows. `stats` is null when the profile is private and the viewer is someone else. */
export type ProfileView = {
  person: Person;
  isMe: boolean;
  isPrivate: boolean;
  viewerFollows: boolean;
  stats: {
    joined: string;
    streak: number;
    totalXp: number;
    leagueTier: number;
    leagueName: string;
    followers: number;
    following: number;
    achievements: { key: string; title: string; tier: number; tiers: number }[];
  } | null;
};

/** At most this many achievements on a profile: the most recently unlocked, one per achievement, at its highest tier. */
const PROFILE_ACHIEVEMENTS = 3;

/** A learner's profile for `viewerId`, or null when no learner has that username. */
export async function getProfile(
  viewerId: string,
  rawUsername: string,
  now: Date = new Date(),
): Promise<ProfileView | null> {
  const username = normalizeUsername(rawUsername);
  if (!username) return null;
  const user = await db.user.findUnique({
    where: { username },
    select: {
      ...PERSON_SELECT,
      profilePrivate: true,
      createdAt: true,
      timezone: true,
      currentStreak: true,
      lastStreakDay: true,
      totalXp: true,
      leagueTier: true,
    },
  });
  if (!user?.username) return null;
  const person = toPerson({ ...user, username: user.username });
  const isMe = user.id === viewerId;
  const followed = await followedAmong(viewerId, [user.id]);
  const base = { person, isMe, isPrivate: user.profilePrivate, viewerFollows: followed.has(user.id) };
  if (user.profilePrivate && !isMe) return { ...base, stats: null };

  const [followers, following, unlocks] = await Promise.all([
    db.follow.count({ where: { followeeId: user.id, follower: publicOnly } }),
    db.follow.count({ where: { followerId: user.id, followee: publicOnly } }),
    db.achievementUnlock.findMany({
      where: { userId: user.id },
      select: { achievementKey: true, tier: true, unlockedAt: true },
      orderBy: [{ unlockedAt: "desc" }, { tier: "desc" }],
    }),
  ]);
  const seen = new Set<string>();
  const achievements = [];
  for (const u of unlocks) {
    if (seen.has(u.achievementKey)) continue;
    const def = ACHIEVEMENTS.find((a) => a.key === u.achievementKey);
    if (!def) continue;
    seen.add(u.achievementKey);
    const tier = Math.max(...unlocks.filter((x) => x.achievementKey === u.achievementKey).map((x) => x.tier));
    achievements.push({ key: def.key, title: def.title, tier, tiers: def.tiers.length });
    if (achievements.length === PROFILE_ACHIEVEMENTS) break;
  }
  return {
    ...base,
    stats: {
      joined: user.createdAt.toLocaleDateString("en", { month: "long", year: "numeric", timeZone: "UTC" }),
      streak: visibleStreak(user, dayKey(now, user.timezone)),
      totalXp: user.totalXp,
      leagueTier: user.leagueTier,
      leagueName: tierName(user.leagueTier),
      followers,
      following,
      achievements,
    },
  };
}

/** Which side of the follow graph a list shows. */
export type ConnectionKind = "followers" | "following";

/**
 * A profile's followers or the people it follows, newest first, public profiles only. Null for a private
 * profile seen by someone else (and for an unknown username).
 */
export async function listConnections(
  viewerId: string,
  rawUsername: string,
  kind: ConnectionKind,
  page = 0,
): Promise<{ owner: Person; isMe: boolean; page: Page<PersonRow> } | { limited: string } | null> {
  const owner = await db.user.findUnique({
    where: { username: normalizeUsername(rawUsername) },
    select: { ...PERSON_SELECT, profilePrivate: true },
  });
  if (!owner?.username) return null;
  const isMe = owner.id === viewerId;
  if (owner.profilePrivate && !isMe) return null;
  // Reading someone else's lists is metered like search, so the graph cannot be crawled for free.
  if (!isMe) {
    const limit = await consume(connectionsKey(viewerId), RATE_LIMITS.connections);
    if (!limit.allowed) return { limited: limitMessage(limit.retryAfterSeconds) };
  }
  const rows = await db.follow.findMany({
    where:
      kind === "followers"
        ? { followeeId: owner.id, follower: publicOnly }
        : { followerId: owner.id, followee: publicOnly },
    select: { follower: { select: PERSON_SELECT }, followee: { select: PERSON_SELECT } },
    orderBy: [{ createdAt: "desc" }, kind === "followers" ? { followerId: "asc" } : { followeeId: "asc" }],
    skip: clampPage(page) * PAGE_SIZE,
    take: PAGE_SIZE + 1,
  });
  const people = rows
    .slice(0, PAGE_SIZE)
    .map((r) => (kind === "followers" ? r.follower : r.followee))
    .filter((u): u is PersonRecord & { username: string } => u.username !== null)
    .map(toPerson);
  return {
    owner: toPerson({ ...owner, username: owner.username }),
    isMe,
    page: {
      rows: await withViewerState(viewerId, people),
      hasMore: rows.length > PAGE_SIZE && clampPage(page) < MAX_PAGE,
    },
  };
}

/** The viewer's own count of people they follow, for the Friends page. */
export async function countFollowing(viewerId: string): Promise<number> {
  return db.follow.count({ where: { followerId: viewerId, followee: publicOnly } });
}

/** The public people the viewer follows, newest follow first, capped at `MAX_FRIENDS_READ`. */
async function followedPeople(viewerId: string): Promise<(Person & { createdAt: Date })[]> {
  const rows = await db.follow.findMany({
    where: { followerId: viewerId, followee: publicOnly },
    select: { createdAt: true, followee: { select: PERSON_SELECT } },
    orderBy: [{ createdAt: "desc" }, { followeeId: "asc" }],
    take: MAX_FRIENDS_READ,
  });
  return rows.flatMap((r) =>
    r.followee.username
      ? [{ ...toPerson({ ...r.followee, username: r.followee.username }), createdAt: r.createdAt }]
      : [],
  );
}

export type FriendRow = {
  rank: number;
  userId: string;
  name: string;
  username: string | null;
  xp: number;
  avatarHue: number;
  isMe: boolean;
};
export type FriendsBoard = { resetsAt: string; rows: FriendRow[]; following: number };

/**
 * This week's XP for the viewer and the public learners they follow, ranked as leagues rank (more XP
 * first, then whoever got there earlier). Uses the league week, so the two boards reset together. The
 * viewer's row is always present, even with nothing earned yet.
 */
export async function getFriendsBoard(viewerId: string, now: Date = new Date()): Promise<FriendsBoard> {
  const week = weekKey(now);
  const [me, friends] = await Promise.all([
    db.user.findUniqueOrThrow({
      where: { id: viewerId },
      select: { id: true, name: true, username: true, avatarHue: true },
    }),
    followedPeople(viewerId),
  ]);
  const xp = await weeklyXp(db, [viewerId, ...friends.map((f) => f.userId)], week);
  const people = new Map<string, { name: string; username: string | null; avatarHue: number }>([
    [me.id, me],
    ...friends.map((f): [string, { name: string; username: string | null; avatarHue: number }] => [f.userId, f]),
  ]);
  const ranked = rankMembers(
    [...people.keys()].map((userId) => ({
      userId,
      xp: xp.get(userId)?.xp ?? 0,
      reachedAt: xp.get(userId)?.reachedAt ?? weekKeyStart(week),
    })),
  );
  const toRow = (m: (typeof ranked)[number]): FriendRow => {
    const p = people.get(m.userId)!;
    return {
      rank: m.rank,
      userId: m.userId,
      name: p.name,
      username: p.username,
      xp: m.xp,
      avatarHue: p.avatarHue,
      isMe: m.userId === viewerId,
    };
  };
  const top = ranked.slice(0, BOARD_ROWS).map(toRow);
  const mine = ranked.find((m) => m.userId === viewerId)!;
  return {
    resetsAt: weekKeyEnd(week).toISOString(),
    rows: top.some((r) => r.isMe) ? top : [...top, toRow(mine)],
    following: friends.length,
  };
}

export type FeedRow = { id: string; person: Person; at: Date; text: string };

/**
 * What the viewer's public follows did in the last `FEED_DAYS` days: achievements unlocked (a Wildfire
 * unlock reads as a streak milestone) and league promotions. Read from the tables that already hold them.
 */
export async function getFeed(viewerId: string, now: Date = new Date()): Promise<FeedRow[]> {
  const friends = await followedPeople(viewerId);
  if (friends.length === 0) return [];
  const ids = friends.map((f) => f.userId);
  const since = new Date(now.getTime() - FEED_DAYS * 86_400_000);
  const [unlocks, promotions] = await Promise.all([
    db.achievementUnlock.findMany({ where: { userId: { in: ids }, unlockedAt: { gte: since } } }),
    db.leagueResult.findMany({ where: { userId: { in: ids }, outcome: "promoted", settledAt: { gte: since } } }),
  ]);
  const events: FeedEvent[] = [
    ...unlocks.map((u): FeedEvent => ({
      kind: "achievement",
      userId: u.userId,
      at: u.unlockedAt,
      achievementKey: u.achievementKey,
      tier: u.tier,
    })),
    ...promotions.map((p): FeedEvent => ({ kind: "promotion", userId: p.userId, at: p.settledAt, toTier: p.toTier })),
  ];
  const byId = new Map(friends.map((f) => [f.userId, f]));
  return buildFeed(events, now).flatMap((item) => {
    const person = byId.get(item.userId);
    return person ? [{ id: item.id, person, at: item.at, text: item.text }] : [];
  });
}

/** A handle for a new account: the name's letters plus a number, the first one nobody holds. */
export async function pickAvailableUsername(name: string): Promise<string> {
  for (let attempt = 0; attempt < 8; attempt++) {
    const candidate = suggestUsername(name, randomInt(1000, 10_000));
    // Only a handle the app itself would accept: a name can never make a generated one fail validation.
    if (!validateUsername(candidate).ok) continue;
    if (!(await db.user.findUnique({ where: { username: candidate }, select: { id: true } }))) return candidate;
  }
  // Eight misses in a row is vanishingly unlikely; a long random tail settles it.
  return suggestUsername("", randomInt(100_000, 1_000_000));
}

export type UsernameOutcome = { ok: true; username: string } | { ok: false; error: string };

/**
 * Check a typed username for the settings form. Does not write: the caller saves it with the other
 * settings and maps a unique-index collision (`isUsernameTaken`) to the same message.
 * Rate-limited only when the handle actually changes, so re-saving settings is free.
 */
export async function checkUsernameChange(
  userId: string,
  current: string | null,
  raw: string,
): Promise<UsernameOutcome> {
  // Keeping the current handle always succeeds, even if today's rules would refuse it: an old handle must
  // never stop a learner saving their other settings.
  if (current !== null && normalizeUsername(raw) === current) return { ok: true, username: current };
  const checked = validateUsername(raw);
  if (!checked.ok) return checked;
  // Taken is checked before the allowance is spent, so probing for free names does not lock anyone out.
  if (await db.user.findUnique({ where: { username: checked.username }, select: { id: true } }))
    return { ok: false, error: USERNAME_TAKEN };
  const limit = await consume(usernameChangeKey(userId), RATE_LIMITS.usernameChange);
  if (!limit.allowed) return { ok: false, error: limitMessage(limit.retryAfterSeconds) };
  return { ok: true, username: checked.username };
}

export const USERNAME_TAKEN = "That username is taken. Try another.";

/**
 * True for the unique-index error on `User.username`. Under the pg driver adapter the error names the index
 * ("User_username_key") deep inside `meta` rather than in `meta.target`, so the whole `meta` is searched.
 */
export function isUsernameTaken(e: unknown): boolean {
  if (!(e instanceof Prisma.PrismaClientKnownRequestError) || e.code !== "P2002") return false;
  return JSON.stringify(e.meta ?? {}).includes("User_username_key");
}

export type ReportOutcome = { ok: true } | { ok: false; error: string };

/** Record the viewer's report of a profile for the owner to review. One per reporter and profile; reporting again updates the reason. */
export async function reportProfile(viewerId: string, rawUsername: string, reason: string): Promise<ReportOutcome> {
  if (!(REPORT_REASONS as readonly string[]).includes(reason)) return { ok: false, error: "Pick a reason." };
  const limit = await consume(profileReportKey(viewerId), RATE_LIMITS.profileReport);
  if (!limit.allowed) return { ok: false, error: limitMessage(limit.retryAfterSeconds) };
  const found = await findTarget(viewerId, rawUsername, "You can’t report yourself.");
  if (found.error !== undefined) return { ok: false, error: found.error };
  await db.profileReport.upsert({
    where: { reporterId_reportedId: { reporterId: viewerId, reportedId: found.target.id } },
    create: { reporterId: viewerId, reportedId: found.target.id, reason },
    update: { reason },
  });
  return { ok: true };
}
