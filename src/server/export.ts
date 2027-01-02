/**
 * "Download my data": everything the app stores about one learner, as a plain JSON-able object.
 *
 * It takes the learner's id from the session (never from the request), reads only rows with that id, and leaves
 * out the password hash. Other people appear only as a username and name, and only when their profile is
 * public: a private profile is not shown in follower lists in the app, so it is counted here but not named.
 * Chat with the tutor is not stored on the server, so it has no section. Claude-written explanations of the
 * learner's answers (`AnswerExplanation`) are listed, since they can quote what the learner typed. Friend streaks
 * are listed from the learner's side, naming the friend under the same public-profile rule. Story reads
 * (`storyAttempts`, with every answer) and per-story progress name the story by its slug. Reminder devices
 * are listed by push address and dates; the browser's encryption keys for them are left out, like the password hash.
 * Email verification is listed (when, and any address a pending change would move to); emailed link tokens and the
 * session version are not, since they are keys rather than data about the learner.
 */
import "server-only";
import { db } from "@/lib/db";
import { formatReminderTime } from "@/lib/reminders/schedule";

/** Bumped when a section is renamed or removed, so a script reading the file can tell. */
export const EXPORT_FORMAT_VERSION = 1;

type Person = { username: string | null; name: string; since: Date };

/** Name the public profiles in a follow list; count the rest. */
function people(
  rows: { createdAt: Date; user: { username: string | null; name: string; profilePrivate: boolean } }[],
): {
  people: Person[];
  notListed: number;
} {
  const shown = rows.filter((r) => !r.user.profilePrivate);
  return {
    people: shown.map((r) => ({ username: r.user.username, name: r.user.name, since: r.createdAt })),
    notListed: rows.length - shown.length,
  };
}

export async function buildExport(userId: string) {
  const byUser = { where: { userId } };
  const person = { select: { username: true, name: true, profilePrivate: true } } as const;
  const [
    user,
    lessonAttempts,
    lessonProgress,
    unitCrowns,
    xpEvents,
    dailyActivity,
    gemTransactions,
    streakFreezeUses,
    achievements,
    grammarProgress,
    cardFlags,
    xpBoosts,
    speedRounds,
    leagueMemberships,
    leagueResults,
    following,
    followers,
    reportsMade,
    reviewedExercises,
    reviewedVerbTables,
    generationRuns,
    answerExplanations,
    pushSubscriptions,
    monthlyBadges,
    friendStreaks,
    pendingEmailChange,
    storyAttempts,
    storyProgress,
  ] = await Promise.all([
    db.user.findUniqueOrThrow({ where: { id: userId }, omit: { passwordHash: true, sessionVersion: true } }),
    db.lessonAttempt.findMany({
      ...byUser,
      orderBy: { startedAt: "asc" },
      include: { answers: { orderBy: { createdAt: "asc" } } },
    }),
    db.lessonProgress.findMany(byUser),
    db.unitCrown.findMany({ ...byUser, orderBy: { crownedAt: "asc" } }),
    db.xpEvent.findMany({ ...byUser, orderBy: { createdAt: "asc" } }),
    db.dailyActivity.findMany({ ...byUser, orderBy: { day: "asc" } }),
    db.gemTransaction.findMany({ ...byUser, orderBy: { createdAt: "asc" } }),
    db.streakFreezeUse.findMany({ ...byUser, orderBy: { day: "asc" } }),
    db.achievementUnlock.findMany({ ...byUser, orderBy: { unlockedAt: "asc" } }),
    db.patternProgress.findMany(byUser),
    db.cardFlag.findMany({ ...byUser, orderBy: { createdAt: "asc" } }),
    db.xpBoostGrant.findMany({ ...byUser, orderBy: { createdAt: "asc" } }),
    db.challengeRound.findMany({ ...byUser, orderBy: { startedAt: "asc" } }),
    db.leagueMembership.findMany({ ...byUser, orderBy: { week: "asc" } }),
    db.leagueResult.findMany({ ...byUser, orderBy: { week: "asc" } }),
    db.follow.findMany({
      where: { followerId: userId },
      orderBy: { createdAt: "asc" },
      select: { createdAt: true, followee: person },
    }),
    db.follow.findMany({
      where: { followeeId: userId },
      orderBy: { createdAt: "asc" },
      select: { createdAt: true, follower: person },
    }),
    db.profileReport.findMany({
      where: { reporterId: userId },
      orderBy: { createdAt: "asc" },
      select: { reason: true, createdAt: true, reported: { select: { username: true } } },
    }),
    // Course work a reviewer did: kept after deletion without their name, so it is listed here while it is theirs.
    db.exercise.findMany({ where: { reviewedById: userId }, select: { id: true, status: true, reviewedAt: true } }),
    db.verbTable.findMany({ where: { reviewedById: userId }, select: { id: true, status: true, reviewedAt: true } }),
    db.generationRun.findMany({
      where: { requestedById: userId },
      orderBy: { createdAt: "asc" },
      select: { id: true, skillId: true, provider: true, model: true, exerciseCount: true, createdAt: true },
    }),
    db.answerExplanation.findMany({
      ...byUser,
      orderBy: { createdAt: "asc" },
      select: { exerciseId: true, text: true, model: true, createdAt: true, updatedAt: true },
    }),
    db.pushSubscription.findMany({
      ...byUser,
      orderBy: { createdAt: "asc" },
      select: { endpoint: true, createdAt: true, lastSuccessAt: true, failureCount: true },
    }),
    db.monthlyBadge.findMany({ ...byUser, orderBy: { month: "asc" } }),
    db.friendStreak.findMany({
      where: { OR: [{ userAId: userId }, { userBId: userId }] },
      orderBy: { createdAt: "asc" },
      include: { userA: person, userB: person },
    }),
    // Issuing a change token replaces the previous one, so there is at most one.
    db.accountToken.findFirst({
      where: { userId, kind: "EMAIL_CHANGE", expiresAt: { gt: new Date() } },
      select: { email: true, expiresAt: true },
    }),
    db.storyAttempt.findMany({
      ...byUser,
      orderBy: { startedAt: "asc" },
      include: {
        version: { select: { story: { select: { slug: true } } } },
        answers: {
          orderBy: { createdAt: "asc" },
          select: { step: true, answer: true, correct: true, createdAt: true },
        },
      },
    }),
    db.storyProgress.findMany({
      ...byUser,
      orderBy: { firstCompletedAt: "asc" },
      include: { story: { select: { slug: true } } },
    }),
  ]);

  const { id, email, name, username, createdAt, timezone, dailyGoalXp, soundEffects, theme, profilePrivate, ...rest } =
    user;
  const stats = {
    totalXp: rest.totalXp,
    hearts: rest.hearts,
    currentStreak: rest.currentStreak,
    longestStreak: rest.longestStreak,
    lastStreakDay: rest.lastStreakDay,
    gems: rest.gems,
    streakFreezes: rest.streakFreezes,
    leagueTier: rest.leagueTier,
    xpBoostUntil: rest.xpBoostUntil,
    // Hearts are stored as of `heartsUpdatedAt` and refill with time; the app computes the live value from both.
    heartsUpdatedAt: rest.heartsUpdatedAt,
    streakBrokenOn: rest.streakBrokenOn,
  };
  return {
    formatVersion: EXPORT_FORMAT_VERSION,
    exportedAt: new Date(),
    profile: {
      id,
      email,
      name,
      username,
      createdAt,
      avatarHue: rest.avatarHue,
      isReviewer: rest.isReviewer,
      onboardedAt: rest.onboardedAt,
      learningReason: rest.learningReason,
      emailVerified: rest.emailVerified,
      pendingEmailChange,
    },
    settings: {
      dailyGoalXp,
      timezone,
      soundEffects,
      theme,
      profilePrivate,
      reminderTime: formatReminderTime(rest.reminderMinutes),
    },
    stats,
    lessonAttempts,
    lessonProgress,
    unitCrowns,
    xpEvents,
    dailyActivity,
    gemTransactions,
    streakFreezeUses,
    achievements,
    grammarProgress,
    cardFlags,
    xpBoosts,
    speedRounds,
    leagueMemberships,
    leagueResults,
    storyAttempts: storyAttempts.map(({ version, ...attempt }) => ({ story: version.story.slug, ...attempt })),
    storyProgress: storyProgress.map(({ story, ...progress }) => ({ story: story.slug, ...progress })),
    reminders: { lastReminderAt: rest.lastReminderAt, devices: pushSubscriptions },
    following: people(following.map((f) => ({ createdAt: f.createdAt, user: f.followee }))),
    followers: people(followers.map((f) => ({ createdAt: f.createdAt, user: f.follower }))),
    reviewedExercises,
    reviewedVerbTables,
    generationRuns,
    answerExplanations,
    monthlyBadges,
    // A friend streak is shared: the friend is named only while their profile is public, like the follow lists.
    friendStreaks: friendStreaks.map((f) => {
      const friend = f.userAId === userId ? f.userB : f.userA;
      return {
        friend: friend.profilePrivate ? null : { username: friend.username, name: friend.name },
        status: f.status,
        invitedByMe: f.invitedById === userId,
        createdAt: f.createdAt,
        acceptedAt: f.acceptedAt,
        startDay: f.startDay,
        length: f.length,
        lastDay: f.lastDay,
      };
    }),
    reportsMade: reportsMade.map((r) => ({
      reportedUsername: r.reported.username,
      reason: r.reason,
      createdAt: r.createdAt,
    })),
  };
}
