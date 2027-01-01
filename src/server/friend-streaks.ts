/**
 * Friend streaks on the server: invites between mutual friends, accepting, declining and ending them, and
 * settling the shared count from both friends' goal days (the rule is pure, in `lib/game/friend-streak`).
 *
 * Writes that judge a streak (invite, accept, settle) hold both friends' learner locks, taken in id order
 * (the pair's stored order, as league settlement does), so they serialise with each other and with each
 * friend's own lessons. Removing a row (decline, cancel, end, unfollow) needs no lock: a settle that loses the
 * race updates nothing.
 *
 * Privacy, as in `server/social`: only mutual follows can start one, a private profile can't be invited, and
 * only the fields in `FRIEND_SELECT` leave this file. A friend who later turns their profile private keeps the
 * streak, but other learners stop seeing them in it on profiles. Invites are rate-limited through the shared
 * Postgres limiter.
 */
import "server-only";
import { db } from "@/lib/db";
import type { FriendStreak, Prisma } from "@/generated/prisma/client";
import {
  friendStreakDay,
  friendStreakSlotsFree,
  friendStreakStartDay,
  MAX_FRIEND_STREAKS,
  settleFriendStreak,
  type FriendSide,
  type FriendStreakState,
} from "@/lib/game/friend-streak";
import { addDays, dayKey } from "@/lib/game/streak";
import { RATE_LIMITS, friendStreakInviteKey, limitMessage } from "@/lib/rate-limit";
import { normalizeUsername } from "@/lib/social/username";
import { lockLearner } from "./lock";
import { consume } from "./rate-limit-db";
import type { Person } from "./social";

type Client = Prisma.TransactionClient | typeof db;

/** The user columns read for a friend: the public `Person` fields plus what the privacy rules need. */
const FRIEND_SELECT = { id: true, name: true, username: true, avatarHue: true, profilePrivate: true } as const;
type FriendRecord = { id: string; name: string; username: string | null; avatarHue: number; profilePrivate: boolean };

/** A streak the viewer is in, as the friends screen shows it. `day` is the day both still need to reach their goal on. */
export type FriendStreakView = {
  id: string;
  friend: Person;
  length: number;
  day: string;
  youDone: boolean;
  friendDone: boolean;
  /** The viewer's local today, which differs from `day` when the two friends are on different dates. */
  today: string;
  /** The viewer reached their goal on their own today (loaded from `day` on, so known whenever `day` <= `today`). */
  youToday: boolean;
};
/** An open invite, sent or received. */
export type FriendStreakInvite = { id: string; person: Person; sentAt: Date };
export type FriendStreaks = {
  active: FriendStreakView[];
  incoming: FriendStreakInvite[];
  outgoing: FriendStreakInvite[];
  slotsFree: number;
};

export type FriendStreakOutcome = { ok: true } | { ok: false; error: string };
export type InviteOutcome = { ok: true; status: "invited" | "active" } | { ok: false; error: string };

const NOT_MUTUAL = "You can start a friend streak only with someone you follow who follows you back.";
const FULL = `You can have up to ${MAX_FRIEND_STREAKS} friend streaks, counting invites you’ve sent.`;
const GONE = "That invite is no longer open.";

/** The pair in stored order. */
const ordered = (x: string, y: string): [string, string] => (x < y ? [x, y] : [y, x]);
const pairWhere = (x: string, y: string) => {
  const [userAId, userBId] = ordered(x, y);
  return { userAId_userBId: { userAId, userBId } };
};
/** Rows `userId` is in. */
const involving = (userId: string) => ({ OR: [{ userAId: userId }, { userBId: userId }] });

const toPerson = (u: FriendRecord & { username: string }): Person => ({
  userId: u.id,
  name: u.name,
  username: u.username,
  avatarHue: u.avatarHue,
});

/** Take both friends' learner locks in id order. */
async function lockPair(tx: Prisma.TransactionClient, x: string, y: string): Promise<void> {
  const [first, second] = ordered(x, y);
  await lockLearner(tx, first);
  await lockLearner(tx, second);
}

/** Whether `x` and `y` follow each other. */
async function areMutual(client: Client, x: string, y: string): Promise<boolean> {
  const count = await client.follow.count({
    where: {
      OR: [
        { followerId: x, followeeId: y },
        { followerId: y, followeeId: x },
      ],
    },
  });
  return count === 2;
}

/** Slots `userId` has left: active streaks and invites they sent count; invites they received don't. */
async function slotsFree(client: Client, userId: string): Promise<number> {
  const [active, sentPending] = await Promise.all([
    client.friendStreak.count({ where: { ...involving(userId), status: "ACTIVE" } }),
    client.friendStreak.count({ where: { invitedById: userId, status: "PENDING" } }),
  ]);
  return friendStreakSlotsFree({ active, sentPending });
}

/** Turn a pending row into a streak starting on the earlier of the two friends' local days. Caller holds both locks. */
async function activateInTx(tx: Prisma.TransactionClient, row: FriendStreak, now: Date): Promise<void> {
  const users = await tx.user.findMany({
    where: { id: { in: [row.userAId, row.userBId] } },
    select: { timezone: true },
  });
  const [a, b] = users.map((u) => dayKey(now, u.timezone));
  await tx.friendStreak.update({
    where: { id: row.id },
    data: {
      status: "ACTIVE",
      acceptedAt: now,
      startDay: friendStreakStartDay(a ?? dayKey(now, "UTC"), b ?? dayKey(now, "UTC")),
      length: 0,
      lastDay: null,
    },
  });
}

/**
 * Invite `rawUsername` to a friend streak. Needs a mutual follow and a public profile, and a free slot for the
 * viewer. If they had already invited the viewer, this accepts their invite instead of sending a second.
 */
export async function inviteFriendStreak(
  viewerId: string,
  rawUsername: string,
  now: Date = new Date(),
): Promise<InviteOutcome> {
  const limit = await consume(friendStreakInviteKey(viewerId), RATE_LIMITS.friendStreakInvite);
  if (!limit.allowed) return { ok: false, error: limitMessage(limit.retryAfterSeconds) };
  const username = normalizeUsername(rawUsername);
  const target = username
    ? await db.user.findUnique({ where: { username }, select: { id: true, profilePrivate: true } })
    : null;
  if (!target) return { ok: false, error: "We couldn’t find that learner." };
  if (target.id === viewerId) return { ok: false, error: "A friend streak needs a friend." };
  if (target.profilePrivate) return { ok: false, error: "This profile is private." };
  // A streak a missed day has ended still holds a slot until it is settled, so settle before counting.
  await settledFor(viewerId, now);

  return db.$transaction(async (tx): Promise<InviteOutcome> => {
    await lockPair(tx, viewerId, target.id);
    if (!(await areMutual(tx, viewerId, target.id))) return { ok: false, error: NOT_MUTUAL };
    const existing = await tx.friendStreak.findUnique({ where: pairWhere(viewerId, target.id) });
    if (existing?.status === "ACTIVE") return { ok: false, error: "You already have a friend streak together." };
    if (existing && existing.invitedById === viewerId) return { ok: false, error: "You’ve already sent an invite." };
    if ((await slotsFree(tx, viewerId)) === 0) return { ok: false, error: FULL };
    if (existing) {
      // They invited the viewer first: inviting back is accepting.
      if ((await tx.friendStreak.count({ where: { ...involving(target.id), status: "ACTIVE" } })) >= MAX_FRIEND_STREAKS)
        return { ok: false, error: "They already have as many friend streaks as they can." };
      await activateInTx(tx, existing, now);
      return { ok: true, status: "active" };
    }
    const [userAId, userBId] = ordered(viewerId, target.id);
    await tx.friendStreak.create({ data: { userAId, userBId, invitedById: viewerId, createdAt: now } });
    return { ok: true, status: "invited" };
  });
}

/** Accept (`accept` true) or decline an invite the viewer received. Accepting needs a free slot and a mutual follow. */
export async function respondToFriendStreak(
  viewerId: string,
  streakId: string,
  accept: boolean,
  now: Date = new Date(),
): Promise<FriendStreakOutcome> {
  const peek = await db.friendStreak.findUnique({ where: { id: streakId } });
  if (!peek || peek.status !== "PENDING" || peek.invitedById === viewerId) return { ok: false, error: GONE };
  if (peek.userAId !== viewerId && peek.userBId !== viewerId) return { ok: false, error: GONE };
  if (!accept) {
    await db.friendStreak.deleteMany({ where: { id: streakId, status: "PENDING" } });
    return { ok: true };
  }
  // Both friends' slots are counted below; settle their streaks first so an ended one doesn't hold a slot.
  await settledFor(viewerId, now);
  await settledFor(peek.invitedById, now);
  return db.$transaction(async (tx): Promise<FriendStreakOutcome> => {
    await lockPair(tx, peek.userAId, peek.userBId);
    const row = await tx.friendStreak.findUnique({ where: { id: streakId } });
    if (!row || row.status !== "PENDING") return { ok: false, error: GONE };
    if (!(await areMutual(tx, row.userAId, row.userBId))) {
      await tx.friendStreak.delete({ where: { id: row.id } });
      return { ok: false, error: NOT_MUTUAL };
    }
    if ((await slotsFree(tx, viewerId)) === 0) return { ok: false, error: FULL };
    const inviterActive = await tx.friendStreak.count({ where: { ...involving(row.invitedById), status: "ACTIVE" } });
    if (inviterActive >= MAX_FRIEND_STREAKS)
      return { ok: false, error: "They already have as many friend streaks as they can." };
    await activateInTx(tx, row, now);
    return { ok: true };
  });
}

/** End a streak, or cancel or decline an invite, the viewer is part of. Idempotent. */
export async function endFriendStreak(viewerId: string, streakId: string): Promise<FriendStreakOutcome> {
  await db.friendStreak.deleteMany({ where: { id: streakId, ...involving(viewerId) } });
  return { ok: true };
}

/** End any streak or invite between two learners (an unfollow either way; a block feature, if one is added, must call it too). */
export async function endFriendStreakBetween(x: string, y: string): Promise<void> {
  const [userAId, userBId] = ordered(x, y);
  await db.friendStreak.deleteMany({ where: { userAId, userBId } });
}

/** Each friend's side of the rule: their local today and their goal days from `from` on. */
async function sides(client: Client, row: FriendStreak, from: string, now: Date): Promise<[FriendSide, FriendSide]> {
  const [users, days] = await Promise.all([
    client.user.findMany({ where: { id: { in: [row.userAId, row.userBId] } }, select: { id: true, timezone: true } }),
    client.dailyActivity.findMany({
      where: { userId: { in: [row.userAId, row.userBId] }, goalMet: true, day: { gte: from } },
      select: { userId: true, day: true },
    }),
  ]);
  const side = (userId: string): FriendSide => ({
    today: dayKey(now, users.find((u) => u.id === userId)?.timezone ?? "UTC"),
    goalDays: new Set(days.filter((d) => d.userId === userId).map((d) => d.day)),
  });
  return [side(row.userAId), side(row.userBId)];
}

const stateOf = (row: FriendStreak): FriendStreakState => ({
  length: row.length,
  lastDay: row.lastDay,
  // Set on accept; an active row always has it.
  startDay: row.startDay ?? dayKey(row.acceptedAt ?? row.createdAt, "UTC"),
});
const nextDayOf = (s: FriendStreakState) => (s.lastDay === null ? s.startDay : addDays(s.lastDay, 1));

/**
 * Settle one active streak: the pure rule first, and only when it would change something, both locks and a
 * fresh read before writing. Returns the row as it now stands, or null when a missed day ended it.
 */
async function settleOne(
  row: FriendStreak,
  now: Date,
): Promise<{ row: FriendStreak; sides: [FriendSide, FriendSide] } | null> {
  const first = await sides(db, row, nextDayOf(stateOf(row)), now);
  if (!settleFriendStreak(stateOf(row), ...first).changed) return { row, sides: first };
  return db.$transaction(async (tx) => {
    await lockPair(tx, row.userAId, row.userBId);
    const current = await tx.friendStreak.findUnique({ where: { id: row.id } });
    if (!current || current.status !== "ACTIVE") return null;
    const fresh = await sides(tx, current, nextDayOf(stateOf(current)), now);
    const out = settleFriendStreak(stateOf(current), ...fresh);
    if (out.ended) {
      await tx.friendStreak.delete({ where: { id: current.id } });
      return null;
    }
    if (!out.changed) return { row: current, sides: fresh };
    const updated = await tx.friendStreak.update({
      where: { id: current.id },
      data: { length: out.state.length, lastDay: out.state.lastDay, startDay: out.state.startDay },
    });
    return { row: updated, sides: fresh };
  });
}

/**
 * Settle every active streak `userId` is in and return the survivors with their sides. Runs on `/friends` (where
 * `userId` is one of each pair) and before the invite and accept slot checks. A failed settlement (lock wait,
 * deadlock) is logged and the stored row used, since the next view settles again.
 */
async function settledFor(userId: string, now: Date) {
  const rows = await db.friendStreak.findMany({
    where: { ...involving(userId), status: "ACTIVE" },
    include: { userA: { select: FRIEND_SELECT }, userB: { select: FRIEND_SELECT } },
    orderBy: [{ acceptedAt: "asc" }, { id: "asc" }],
  });
  const out = [];
  for (const row of rows) {
    let settled: Awaited<ReturnType<typeof settleOne>>;
    try {
      settled = await settleOne(row, now);
    } catch (error) {
      console.error(`friend streak settlement failed for ${row.id}`, error);
      settled = { row, sides: await sides(db, row, nextDayOf(stateOf(row)), now) };
    }
    if (settled) out.push({ ...settled, userAId: row.userAId, userA: row.userA, userB: row.userB });
  }
  return out;
}

/** The friend in a row, from `userId`'s side, or null for a fixture row without a username. */
function friendOf(row: { userAId: string; userA: FriendRecord; userB: FriendRecord }, userId: string) {
  const friend = row.userAId === userId ? row.userB : row.userA;
  return friend.username ? { record: friend, person: toPerson({ ...friend, username: friend.username }) } : null;
}

/** The viewer's streaks (settled first) and open invites, for the friends screen. */
export async function getFriendStreaks(viewerId: string, now: Date = new Date()): Promise<FriendStreaks> {
  // Settle first: a streak a missed day ends frees a slot.
  const active = await settledFor(viewerId, now);
  const [pending, free] = await Promise.all([
    db.friendStreak.findMany({
      where: { ...involving(viewerId), status: "PENDING" },
      include: { userA: { select: FRIEND_SELECT }, userB: { select: FRIEND_SELECT } },
      orderBy: [{ createdAt: "desc" }, { id: "asc" }],
    }),
    slotsFree(db, viewerId),
  ]);
  const invites = (sent: boolean) =>
    pending
      .filter((r) => (r.invitedById === viewerId) === sent)
      .flatMap((r) => {
        const friend = friendOf(r, viewerId);
        return friend ? [{ id: r.id, person: friend.person, sentAt: r.createdAt }] : [];
      });
  return {
    active: active.flatMap((s) => {
      const friend = friendOf(s, viewerId);
      if (!friend) return [];
      const mineFirst = s.row.userAId === viewerId;
      const [mine, theirs] = mineFirst ? s.sides : [s.sides[1], s.sides[0]];
      const pendingDay = friendStreakDay(stateOf(s.row), mine, theirs);
      return [
        {
          id: s.row.id,
          friend: friend.person,
          length: s.row.length,
          day: pendingDay.day,
          youDone: pendingDay.aDone,
          friendDone: pendingDay.bDone,
          today: mine.today,
          youToday: mine.goalDays.has(mine.today),
        },
      ];
    }),
    incoming: invites(false),
    outgoing: invites(true),
    slotsFree: free,
  };
}

/**
 * A profile's friend streaks as `viewerId` may see them: the count and the friend. A friend with a private
 * profile is left out, except for the owner and that friend themselves. The caller decides whether the
 * profile itself is visible. Read-only: the rule is applied in memory to the stored rows (a streak a missed day
 * has ended is left out), so viewing someone's profile never locks or writes other learners' rows. The stored
 * row catches up when one of the pair opens `/friends` or invites or accepts, with the same result, because goal
 * days are only ever added.
 */
export async function getProfileFriendStreaks(
  viewerId: string,
  ownerId: string,
  now: Date = new Date(),
): Promise<{ friend: Person; length: number }[]> {
  const rows = await db.friendStreak.findMany({
    where: { ...involving(ownerId), status: "ACTIVE" },
    include: { userA: { select: FRIEND_SELECT }, userB: { select: FRIEND_SELECT } },
    orderBy: [{ acceptedAt: "asc" }, { id: "asc" }],
  });
  const out: { friend: Person; length: number }[] = [];
  for (const row of rows) {
    const friend = friendOf(row, ownerId);
    if (!friend) continue;
    if (friend.record.profilePrivate && viewerId !== ownerId && viewerId !== friend.record.id) continue;
    const settled = settleFriendStreak(stateOf(row), ...(await sides(db, row, nextDayOf(stateOf(row)), now)));
    if (!settled.ended) out.push({ friend: friend.person, length: settled.state.length });
  }
  return out;
}

/** What the viewer's profile button for `otherId` should offer: an invite needs a mutual follow. */
export async function friendStreakWith(
  viewerId: string,
  otherId: string,
): Promise<{ mutual: boolean; streak: { id: string; status: "PENDING" | "ACTIVE"; invitedByMe: boolean } | null }> {
  if (viewerId === otherId) return { mutual: false, streak: null };
  const [mutual, row] = await Promise.all([
    areMutual(db, viewerId, otherId),
    db.friendStreak.findUnique({ where: pairWhere(viewerId, otherId) }),
  ]);
  return {
    mutual,
    streak: row ? { id: row.id, status: row.status, invitedByMe: row.invitedById === viewerId } : null,
  };
}
