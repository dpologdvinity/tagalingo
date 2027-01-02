/**
 * Seeds a fresh, realistic Tagalingo database. Safe to re-run: it wipes and rebuilds.
 *
 *  1. Course structure, word lists and grammar patterns from content/tagalog/course.yaml.
 *  2. Reviewed verb tables from content/tagalog/grammar/verbs.json (skipped when the file is absent).
 *  3. Reviewed exercises from content/tagalog/exercises/*.json (status APPROVED). Imported tables and
 *     exercises have no reviewer account; their review note says who reviewed them.
 *     Lessons without reviewed exercises get stub-generated DRAFTs, waiting in /studio. Then the stories in
 *     content/tagalog/stories/*.json.
 *  4. A demo account (also a reviewer) with a 7-day streak (one day covered by a streak freeze) and
 *     partial progress, plus 24 other learners so the weekly leaderboard looks alive. The demo also
 *     has a gem ledger (107 gems from rewards, one freeze held, plus the gems of the achievement tiers
 *     its history has reached) and a part-done quest day (rewards design §7). The demo shares a friend
 *     streak with one rival, has a friend streak invite from another, and that first rival has two past
 *     monthly badges.
 *
 * Demo login: demo@tagalingo.app / tagalingo-demo
 *
 * SEED_DEMO_DATA=false  → course content only, no demo learners (for a real deployment).
 * Seeding wipes the database, so it refuses to run when real accounts exist (SEED_FORCE=1 overrides).
 */
import "dotenv/config";
import bcrypt from "bcryptjs";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../src/generated/prisma/client";
import { loadCourseFile } from "../src/lib/content/course";
import { importVerbTables } from "../src/lib/content/grammar-persist";
import {
  generateDraftsForEmptyLessons,
  importApprovedExercises,
  syncCourseStructure,
} from "../src/lib/content/persist";
import { COURSE_FILE, CONTENT_DIR } from "../src/lib/content/paths";
import { importStories } from "../src/lib/content/story-load";
import { loadAchievementStats } from "../src/server/achievement-stats";
import { LOCAL_DATABASE_URL } from "../src/lib/env-defaults";
import { achievementCredit, newlyReached } from "../src/lib/game/achievements";
import {
  GEM_RULES,
  STREAK_MILESTONES,
  checkpointCredit,
  milestoneKey,
  perfectKey,
  questKey,
  lessonKey,
  monthlyKey,
} from "../src/lib/game/gems";
import { MONTHLY_GEMS, monthlyChallenge } from "../src/lib/game/monthly";
import type { GemReason } from "../src/lib/game/gems";
import { weekKey, weekStartUtc } from "../src/lib/game/league";
import { QUEST_GEMS, QUEST_WINDOW_MS, dailyQuests, questProgress, tallyDayActivity } from "../src/lib/game/quests";
import { SHOP_ITEMS } from "../src/lib/game/shop";
import { addDays, dayKey, dayKeyDaysAgo, instantOnDayAgo, withinToday } from "../src/lib/game/streak";
import { hash, rng } from "../src/lib/random";
import { DEMO_ACCOUNT } from "../src/lib/demo";
import { suggestUsername } from "../src/lib/social/username";

const { email: DEMO_EMAIL, password: DEMO_PASSWORD } = DEMO_ACCOUNT;

const prisma = new PrismaClient({
  adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL || LOCAL_DATABASE_URL }),
});
const rand = rng(hash("tagalingo-seed"));
const between = (lo: number, hi: number) => lo + Math.floor(rand() * (hi - lo + 1));
/**
 * The most today's seeded rows reach back from now (the attempt's start, 9 minutes, plus its answers).
 * `withinToday` squeezes them to fit when the seed runs just after local midnight.
 */
const TODAY_SPAN_MS = 15 * 60_000;
const DAY = 86_400_000;

const RIVALS = [
  "Marisol Reyes",
  "Paolo Santos",
  "Jasmine Cruz",
  "Miguel Bautista",
  "Liza Garcia",
  "Kenji Tanaka",
  "Bea Villanueva",
  "Carlo Mendoza",
  "Anika Patel",
  "Rafael Dizon",
  "Hannah Lim",
  "Joaquin Ramos",
  "Sofia Navarro",
  "Tomás Herrera",
  "Grace Ocampo",
  "Daniel Kim",
  "Isabel Aquino",
  "Noah Fischer",
  "Camille Torres",
  "Luis Fernandez",
  "Mei Chen",
  "Andrés Castillo",
  "Patricia Flores",
  "Ethan Walker",
];

async function wipe() {
  // Children before parents.
  await prisma.attemptAnswer.deleteMany();
  await prisma.lessonAttempt.deleteMany();
  await prisma.lessonProgress.deleteMany();
  await prisma.xpEvent.deleteMany();
  await prisma.dailyActivity.deleteMany();
  await prisma.exercise.deleteMany();
  await prisma.generationRun.deleteMany();
  await prisma.word.deleteMany();
  await prisma.lesson.deleteMany();
  await prisma.skill.deleteMany();
  await prisma.unit.deleteMany();
  await prisma.course.deleteMany();
  await prisma.streakFreezeUse.deleteMany();
  await prisma.gemTransaction.deleteMany();
  await prisma.leagueCohort.deleteMany(); // memberships and results go with it
  await prisma.user.deleteMany();
}

/** An instant that falls on the local calendar day `daysAgo` days before now. */
function instantDaysAgo(now: Date, daysAgo: number, minutesEarlier = 1) {
  return new Date(now.getTime() - daysAgo * DAY - minutesEarlier * 60_000);
}

async function seedDemoLearner(now: Date, timezone: string) {
  const passwordHash = await bcrypt.hash(DEMO_PASSWORD, 10);
  const demo = await prisma.user.create({
    data: {
      email: DEMO_EMAIL,
      name: "Demo Learner",
      username: "demo_learner",
      passwordHash,
      isReviewer: true,
      timezone,
      dailyGoalXp: 20,
      hearts: 4,
      heartsUpdatedAt: new Date(now.getTime() - 12 * 60_000), // next heart in ~18 min
      avatarHue: 175,
      createdAt: new Date(now.getTime() - 60 * DAY), // history below goes back 41 days
      onboardedAt: new Date(now.getTime() - 60 * DAY + 5 * 60_000), // the demo has been through onboarding
      learningReason: "culture",
      emailVerified: new Date(now.getTime() - 60 * DAY), // a shared inbox-less account: never shown the verify banner
    },
  });

  // Finished: the first three skills and the first lesson of the fourth.
  const skills = await prisma.skill.findMany({
    orderBy: [{ unit: { order: "asc" } }, { order: "asc" }],
    include: { lessons: { orderBy: { order: "asc" } }, unit: { select: { id: true, order: true } } },
  });
  const finished = [...skills.slice(0, 3).flatMap((s) => s.lessons), ...(skills[3]?.lessons.slice(0, 1) ?? [])];

  // Activity history: a current 7-day streak (incl. today) with day 3 covered by a streak freeze,
  // a gap on day 8, an older 12-day streak on days 9-20, then scattered days.
  const activeDays = [0, 1, 2, 4, 5, 6, 7, ...Array.from({ length: 12 }, (_, i) => 9 + i), 26, 28, 31, 34, 42];
  let totalXp = 0;
  for (const daysAgo of activeDays) {
    const xp = daysAgo === 0 ? 15 : between(1, 4) * 10 + (rand() < 0.4 ? 5 : 0);
    const day = dayKeyDaysAgo(now, daysAgo, timezone);
    const createdAt =
      daysAgo === 0
        ? withinToday(now, timezone, 60_000, TODAY_SPAN_MS)
        : instantOnDayAgo(now, daysAgo, timezone, between(1, 600));
    await prisma.xpEvent.create({ data: { userId: demo.id, amount: xp, reason: "lesson", createdAt } });
    await prisma.dailyActivity.create({
      data: { userId: demo.id, day, xp, lessons: Math.max(1, Math.round(xp / 15)), goalMet: xp >= demo.dailyGoalXp },
    });
    totalXp += xp;
  }
  const finishedAt = (i: number) => instantDaysAgo(now, 30 - i * 4);
  await prisma.lessonProgress.createMany({
    data: finished.map((l, i) => ({
      userId: demo.id,
      lessonId: l.id,
      firstCompletedAt: finishedAt(i),
      timesCompleted: 1 + (i % 3),
    })),
  });
  // Unit 1 is crowned. The lessons the demo hasn't played in it are open on the path as if a placement test had
  // unlocked them (source PLACEMENT; no placement attempt is seeded), so the unit is complete and its trophy shows.
  const unit1 = skills.filter((s) => s.unit.order === 1);
  const done = new Set(finished.map((l) => l.id));
  await prisma.lessonProgress.createMany({
    data: unit1
      .flatMap((s) => s.lessons)
      .filter((l) => !done.has(l.id))
      .map((l) => ({
        userId: demo.id,
        lessonId: l.id,
        firstCompletedAt: finishedAt(0),
        timesCompleted: 0,
        source: "PLACEMENT" as const,
      })),
  });
  if (unit1.length > 0)
    await prisma.unitCrown.create({
      data: { userId: demo.id, unitId: unit1[0].unit.id, crownedAt: instantDaysAgo(now, 2) },
    });
  await prisma.lessonAttempt.createMany({
    data: finished.map((l, i) => ({
      userId: demo.id,
      lessonId: l.id,
      status: "COMPLETED" as const,
      startedAt: new Date(finishedAt(i).getTime() - 4 * 60_000),
      completedAt: finishedAt(i),
      mistakes: i % 3,
      xpAwarded: 15,
    })),
  });
  await prisma.user.update({
    where: { id: demo.id },
    data: { totalXp, currentStreak: 7, longestStreak: 12, lastStreakDay: dayKey(now, timezone), streakFreezes: 1 },
  });
  await prisma.streakFreezeUse.create({
    data: { userId: demo.id, day: dayKeyDaysAgo(now, 3, timezone), usedAt: instantOnDayAgo(now, 2, timezone, 600) },
  });
  return demo;
}

/** One planned ledger row; `balanceAfter` is accumulated once the rows are sorted by time. */
type PlannedGems = { at: Date; reason: GemReason; sourceKey: string; amount: number };

/**
 * Gems and quests for the demo learner (rewards design §7). Runs after the exercises are imported
 * because it needs their ids. Gives the demo today's finished Pagbati lesson 2 (every answer
 * correct, so spaced review stays caught up), the whole ledger, and a final guard that throws if
 * the result drifts from 107 gems, one held freeze and exactly one claimed quest.
 */
async function seedDemoRewards(demo: { id: string }, now: Date, timezone: string) {
  // The seven finished lessons, before today's attempt exists.
  const finishedAttempts = await prisma.lessonAttempt.findMany({
    where: { userId: demo.id, kind: "LESSON", status: "COMPLETED" },
    orderBy: { completedAt: "asc" },
    select: { lessonId: true, mistakes: true, completedAt: true },
  });

  const lesson = await prisma.lesson.findFirstOrThrow({
    where: { order: 2, skill: { slug: "pagbati" } },
    include: { exercises: { where: { status: "APPROVED" }, orderBy: [{ order: "asc" }, { createdAt: "asc" }] } },
  });
  const completedAt = withinToday(now, timezone, 5 * 60_000, TODAY_SPAN_MS);
  const attempt = await prisma.lessonAttempt.create({
    data: {
      userId: demo.id,
      kind: "LESSON",
      lessonId: lesson.id,
      status: "COMPLETED",
      exerciseIds: lesson.exercises.map((e) => e.id),
      startedAt: withinToday(now, timezone, 9 * 60_000, TODAY_SPAN_MS),
      completedAt,
      mistakes: 0,
      xpAwarded: 15,
    },
  });
  // Answers are never re-graded once an attempt is complete, so the payload can be empty.
  await prisma.attemptAnswer.createMany({
    data: lesson.exercises.map((e, i) => ({
      attemptId: attempt.id,
      exerciseId: e.id,
      correct: true,
      answer: {},
      createdAt: withinToday(now, timezone, 5 * 60_000 + (lesson.exercises.length - i) * 10_000, TODAY_SPAN_MS),
    })),
  });

  // The ledger as a declarative list; each row gets its own second so ties never reorder it.
  const today = dayKey(now, timezone);
  const rows: PlannedGems[] = [];
  const perDay = new Map<number, number>();
  const plan = (daysAgo: number, reason: GemReason, sourceKey: string, amount: number) => {
    const seq = perDay.get(daysAgo) ?? 0;
    perDay.set(daysAgo, seq + 1);
    // Today's rows sit just after the attempt (4, 3 and 2 minutes ago); older days sit mid-afternoon.
    const at =
      daysAgo === 0
        ? withinToday(now, timezone, (4 - seq) * 60_000, TODAY_SPAN_MS)
        : instantOnDayAgo(now, daysAgo, timezone, 300);
    rows.push({ at: new Date(at.getTime() + (daysAgo === 0 ? 0 : seq * 1000)), reason, sourceKey, amount });
  };
  const dayOf = (daysAgo: number) => dayKeyDaysAgo(now, daysAgo, timezone);
  const mediumQuest = (daysAgo: number) => {
    const q = dailyQuests(demo.id, dayOf(daysAgo)).find((d) => d.tier === "medium")!;
    return questKey(dayOf(daysAgo), q.key);
  };
  const daysAgoOf = (instant: Date) => {
    for (let d = 0; d < 60; d++) if (dayKey(instant, timezone) === dayOf(d)) return d;
    throw new Error("seed: finished lesson older than 60 days");
  };

  for (const a of finishedAttempts) {
    const completed = a.completedAt!;
    const daysAgo = daysAgoOf(completed);
    plan(daysAgo, "LESSON", lessonKey(a.lessonId!, dayKey(completed, timezone)), GEM_RULES.lesson);
    if (a.mistakes === 0)
      plan(daysAgo, "PERFECT_LESSON", perfectKey(a.lessonId!, dayKey(completed, timezone)), GEM_RULES.perfect);
  }
  // One medium quest per lesson day from 20 to 1 days ago (days 3 and 8 had none).
  for (let d = 20; d >= 1; d--) if (d !== 3 && d !== 8) plan(d, "QUEST", mediumQuest(d), QUEST_GEMS.medium);
  plan(14, "STREAK_MILESTONE", milestoneKey(STREAK_MILESTONES[0].days), STREAK_MILESTONES[0].gems);
  plan(7, "STREAK_FREEZE", "purchase:seed-freeze-consumed", -SHOP_ITEMS.streak_freeze.price);
  plan(2, "STREAK_FREEZE", "purchase:seed-freeze-held", -SHOP_ITEMS.streak_freeze.price);
  plan(0, "LESSON", lessonKey(lesson.id, today), GEM_RULES.lesson);
  plan(0, "PERFECT_LESSON", perfectKey(lesson.id, today), GEM_RULES.perfect);
  const easy = dailyQuests(demo.id, today).find((q) => q.tier === "easy")!;
  plan(0, "QUEST", questKey(today, easy.key), QUEST_GEMS.easy);

  rows.sort((a, b) => a.at.getTime() - b.at.getTime());
  let balance = 0;
  const data = rows.map((r) => {
    balance += r.amount;
    if (balance < 0) throw new Error(`seed: ledger balance went negative at ${r.sourceKey}`);
    return {
      userId: demo.id,
      amount: r.amount,
      reason: r.reason,
      sourceKey: r.sourceKey,
      day: dayKey(r.at, timezone),
      balanceAfter: balance,
      createdAt: r.at,
    };
  });
  await prisma.gemTransaction.createMany({ data });
  await prisma.user.update({ where: { id: demo.id }, data: { gems: balance } });

  await assertDemoRewards(demo.id, now, timezone);
}

/**
 * Achievements for the demo learner: every tier their seeded history has reached, recorded as an unlock
 * and paid through the ledger exactly as `syncAchievementsInTx` would on a first visit (same stats code, same
 * `achievement:<key>:<tier>` keys). The rows are appended after the existing ledger, a second apart, so
 * ledger order stays write order. Throws if the balance and the ledger drift apart.
 */
async function seedDemoAchievements(demo: { id: string }, now: Date, timezone: string) {
  const stats = await loadAchievementStats(prisma, demo.id, now);
  const reached = newlyReached(stats, new Set());
  const last = await prisma.gemTransaction.findFirstOrThrow({
    where: { userId: demo.id },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    select: { createdAt: true, balanceAfter: true },
  });
  let balance = last.balanceAfter;
  // Crowned units paid their one-time checkpoint bonus first, as passing the checkpoint would have.
  const crowns = await prisma.unitCrown.findMany({
    where: { userId: demo.id },
    orderBy: { crownedAt: "asc" },
    select: { unitId: true, unit: { select: { title: true } } },
  });
  const credits = [
    ...crowns.map((c) => ({ r: null, credit: checkpointCredit(c.unitId, c.unit.title) })),
    ...reached.map((r) => ({ r, credit: achievementCredit(r) })),
  ];
  const ledger = credits.map(({ r, credit }, i) => {
    balance += credit.amount;
    const createdAt = new Date(Math.min(now.getTime(), last.createdAt.getTime() + (i + 1) * 1000));
    return { r, createdAt, row: { ...credit, balanceAfter: balance } };
  });
  // Rows can't be stamped past `now`, so make sure each is still strictly later than the one before.
  ledger.forEach((l, i) => {
    const prev = i === 0 ? last.createdAt.getTime() : ledger[i - 1].createdAt.getTime();
    if (l.createdAt.getTime() <= prev) l.createdAt = new Date(prev + 1);
  });
  await prisma.achievementUnlock.createMany({
    data: ledger.flatMap((l) =>
      l.r ? [{ userId: demo.id, achievementKey: l.r.key, tier: l.r.tier, unlockedAt: l.createdAt }] : [],
    ),
  });
  await prisma.gemTransaction.createMany({
    data: ledger.map((l) => ({
      userId: demo.id,
      amount: l.row.amount,
      reason: l.row.reason,
      sourceKey: l.row.sourceKey,
      day: dayKey(l.createdAt, timezone),
      balanceAfter: l.row.balanceAfter,
      createdAt: l.createdAt,
    })),
  });
  await prisma.user.update({ where: { id: demo.id }, data: { gems: balance } });

  const sum = (await prisma.gemTransaction.aggregate({ where: { userId: demo.id }, _sum: { amount: true } }))._sum
    .amount;
  const unlocks = await prisma.achievementUnlock.count({ where: { userId: demo.id } });
  if (sum !== balance || unlocks !== reached.length || reached.length === 0)
    throw new Error(`seed: demo achievements check failed (ledger ${sum}, balance ${balance}, unlocks ${unlocks})`);
}

/**
 * Guard for `seedDemoRewards`: recompute today's quests from the rows (the pure functions the app
 * uses, over the same query shape as `getDayActivity`) and throw unless the demo ends with 107
 * gems matching the ledger sum, one freeze held and exactly one quest claimed.
 */
async function assertDemoRewards(userId: string, now: Date, timezone: string) {
  const user = await prisma.user.findUniqueOrThrow({ where: { id: userId } });
  const sum = (await prisma.gemTransaction.aggregate({ where: { userId }, _sum: { amount: true } }))._sum.amount ?? 0;
  const today = dayKey(now, timezone);
  const window = { gte: new Date(now.getTime() - QUEST_WINDOW_MS), lte: now };
  const [xpEvents, attempts, answers, claimed] = await Promise.all([
    prisma.xpEvent.findMany({ where: { userId, createdAt: window }, select: { amount: true, createdAt: true } }),
    prisma.lessonAttempt.findMany({
      where: { userId, kind: { in: ["LESSON", "PRACTICE"] }, status: "COMPLETED", completedAt: window },
      select: { kind: true, mistakes: true, completedAt: true },
    }),
    prisma.attemptAnswer.findMany({
      where: {
        correct: true,
        createdAt: window,
        attempt: { userId, kind: { in: ["LESSON", "PRACTICE"] } },
        OR: [{ exercise: { type: "listen_select" } }, { exercise: { patterns: { some: {} } } }],
      },
      select: {
        attemptId: true,
        exerciseId: true,
        createdAt: true,
        exercise: { select: { type: true, _count: { select: { patterns: true } } } },
      },
    }),
    prisma.gemTransaction.findMany({ where: { userId, reason: "QUEST", day: today }, select: { sourceKey: true } }),
  ]);
  const activity = tallyDayActivity(
    {
      xpEvents,
      // Only lessons and practice are learning activity; the filter above leaves nothing else, which narrows the type.
      attempts: attempts.flatMap((a) =>
        a.completedAt && (a.kind === "LESSON" || a.kind === "PRACTICE")
          ? [{ ...a, kind: a.kind, completedAt: a.completedAt }]
          : [],
      ),
      answers: answers.map((a) => ({
        attemptId: a.attemptId,
        exerciseId: a.exerciseId,
        createdAt: a.createdAt,
        listening: a.exercise.type === "listen_select",
        grammar: a.exercise._count.patterns > 0,
      })),
    },
    today,
    timezone,
  );
  const quests = dailyQuests(userId, today).map((q) => ({
    key: q.key,
    tier: q.tier,
    ...questProgress(q, activity),
    claimed: claimed.some((c) => c.sourceKey === questKey(today, q.key)),
  }));
  const problems: string[] = [];
  if (sum !== 107) problems.push(`ledger sums to ${sum}, expected 107`);
  if (user.gems !== sum) problems.push(`balance ${user.gems} differs from the ledger sum ${sum}`);
  if (user.streakFreezes !== 1) problems.push(`holds ${user.streakFreezes} freezes, expected 1`);
  if (quests.filter((q) => q.claimed).length !== 1) problems.push("expected exactly one claimed quest today");
  if (quests.some((q) => q.claimed && !q.complete)) problems.push("a claimed quest is not complete");
  if (problems.length > 0) throw new Error(`seed: demo rewards check failed: ${problems.join("; ")}`);
}

async function seedRivals(now: Date): Promise<string[]> {
  const ids: string[] = [];
  const weekStart = weekStartUtc(now).getTime();
  const passwordHash = await bcrypt.hash(`rival-${hash(String(now.getTime()))}`, 4); // never used to log in
  for (const [i, name] of RIVALS.entries()) {
    const user = await prisma.user.create({
      data: {
        email: `${name
          .toLowerCase()
          .normalize("NFD")
          .replace(/[^a-z ]/g, "")
          .replace(/ /g, ".")}@example.com`,
        name,
        username: suggestUsername(name, 100 + i),
        passwordHash,
        avatarHue: (i * 47) % 360,
        dailyGoalXp: [10, 20, 30, 50][i % 4],
        timezone: "Asia/Manila",
        createdAt: new Date(now.getTime() - between(20, 400) * DAY),
      },
    });
    ids.push(user.id);
    // Weekly XP between ~10 and ~420, skewed so a few people lead.
    const sessions = Math.max(1, Math.round(Math.pow(rand(), 1.6) * 22));
    let total = 0;
    const events = Array.from({ length: sessions }, () => {
      const amount = [10, 15, 15, 20, 20][between(0, 4)];
      total += amount;
      return {
        userId: user.id,
        amount,
        reason: "lesson",
        createdAt: new Date(between(weekStart, now.getTime() - 60_000)),
      };
    });
    // Some history from earlier weeks so lifetime XP is larger than weekly XP.
    const history = between(200, 3000);
    events.push({
      userId: user.id,
      amount: history,
      reason: "history",
      createdAt: new Date(weekStart - between(2, 60) * DAY),
    });
    await prisma.xpEvent.createMany({ data: events });
    const streak = between(0, 45);
    await prisma.user.update({
      where: { id: user.id },
      data: {
        totalXp: total + history,
        currentStreak: streak,
        longestStreak: streak + between(0, 30),
        lastStreakDay: streak ? addDays(dayKey(now, "Asia/Manila"), -between(0, 1)) : null,
      },
    });
  }
  return ids;
}

/**
 * League: the demo learner sits in a Silver cohort with 20 rivals this week, and last week they were
 * promoted out of a four-person Bronze cohort. The old result is already seen (no card on first login),
 * and it pays no gems, so the demo ledger stays as `seedDemoRewards` checked it.
 */
async function seedLeague(demo: { id: string }, rivalIds: string[], now: Date) {
  const week = weekKey(now);
  const lastWeek = weekKey(new Date(weekStartUtc(now).getTime() - 1));
  const [promotedRival, stayedA, stayedB, ...others] = rivalIds;
  const current = [promotedRival, ...others.slice(0, 19)];

  await prisma.user.updateMany({ where: { id: { in: [demo.id, ...current] } }, data: { leagueTier: 1 } });
  const cohort = await prisma.leagueCohort.create({ data: { week, tier: 1, size: current.length + 1 } });
  await prisma.leagueMembership.createMany({
    data: [demo.id, ...current].map((userId) => ({ userId, week, tier: 1, cohortId: cohort.id })),
  });

  const past = await prisma.leagueCohort.create({
    data: { week: lastWeek, tier: 0, size: 4, settledAt: weekStartUtc(now) },
  });
  const finish = [
    { userId: promotedRival, rank: 1, xp: 310, outcome: "promoted" as const, toTier: 1 },
    { userId: demo.id, rank: 2, xp: 180, outcome: "promoted" as const, toTier: 1 },
    { userId: stayedA, rank: 3, xp: 95, outcome: "stayed" as const, toTier: 0 },
    { userId: stayedB, rank: 4, xp: 40, outcome: "stayed" as const, toTier: 0 },
  ];
  await prisma.leagueMembership.createMany({
    data: finish.map((f) => ({ userId: f.userId, week: lastWeek, tier: 0, cohortId: past.id })),
  });
  await prisma.leagueResult.createMany({
    data: finish.map((f) => ({
      userId: f.userId,
      week: lastWeek,
      cohortId: past.id,
      fromTier: 0,
      toTier: f.toTier,
      rank: f.rank,
      cohortSize: 4,
      xp: f.xp,
      outcome: f.outcome,
      settledAt: weekStartUtc(now),
      seenAt: weekStartUtc(now),
    })),
  });
}

/**
 * Friends: the demo follows four league rivals (so the Friends board and feed have people), two of them
 * follow the demo back (for friend streaks), and one rival the demo doesn't follow follows the demo. Two followed rivals have recent achievements to show in the feed; the league
 * promotion of the first one comes from `seedLeague`. Their unlock rows carry no gems: rivals never sign in.
 */
async function seedFriends(demo: { id: string }, rivalIds: string[], now: Date) {
  const followed = rivalIds.slice(0, 4);
  await prisma.follow.createMany({
    data: [
      ...followed.map((followeeId, i) => ({
        followerId: demo.id,
        followeeId,
        createdAt: new Date(now.getTime() - (i + 1) * DAY),
      })),
      { followerId: rivalIds[4], followeeId: demo.id, createdAt: new Date(now.getTime() - 2 * DAY) },
      ...followed.slice(0, 2).map((followerId) => ({
        followerId,
        followeeId: demo.id,
        createdAt: new Date(now.getTime() - 2 * DAY),
      })),
    ],
  });
  await prisma.achievementUnlock.createMany({
    data: [
      { userId: followed[0], achievementKey: "wildfire", tier: 3, unlockedAt: new Date(now.getTime() - 1 * DAY) },
      { userId: followed[1], achievementKey: "sage", tier: 2, unlockedAt: new Date(now.getTime() - 3 * DAY) },
    ],
  });
}

/**
 * Friend streaks: the demo and the first rival it follows share one, the second invites the demo to another.
 * The shared one is as long as the demo's run of goal days ending yesterday (the rival reached their goal on
 * those days and today too), so settling it on the first page view changes nothing: it waits on the demo's
 * today, the rival's half already done. That rival also earned the last two months' challenges, each paid
 * through its own ledger like `syncMonthlyChallengeInTx` does.
 */
async function seedFriendStreaks(demo: { id: string }, rivalIds: string[], now: Date, timezone: string) {
  const [partner, inviter] = rivalIds;
  const goalDays = new Set(
    (await prisma.dailyActivity.findMany({ where: { userId: demo.id, goalMet: true }, select: { day: true } })).map(
      (d) => d.day,
    ),
  );
  const today = dayKey(now, timezone);
  let length = 0;
  while (goalDays.has(addDays(today, -(length + 1)))) length++;
  const shared = Array.from({ length: length + 1 }, (_, i) => addDays(today, -i));
  const rival = await prisma.user.findUniqueOrThrow({ where: { id: partner }, select: { dailyGoalXp: true } });
  for (const day of shared) {
    await prisma.dailyActivity.upsert({
      where: { userId_day: { userId: partner, day } },
      create: { userId: partner, day, xp: rival.dailyGoalXp, lessons: 1, goalMet: true },
      update: { goalMet: true },
    });
  }
  const pair = (a: string, b: string) => (a < b ? { userAId: a, userBId: b } : { userAId: b, userBId: a });
  await prisma.friendStreak.createMany({
    data: [
      {
        ...pair(demo.id, partner),
        invitedById: partner,
        status: "ACTIVE",
        createdAt: new Date(now.getTime() - (length + 1) * DAY),
        acceptedAt: new Date(now.getTime() - (length + 1) * DAY),
        startDay: addDays(today, -length),
        length,
        lastDay: length > 0 ? addDays(today, -1) : null,
      },
      { ...pair(demo.id, inviter), invitedById: inviter, createdAt: new Date(now.getTime() - 3_600_000) },
    ],
  });

  const thisMonth = today.slice(0, 7);
  const lastMonth = addDays(`${thisMonth}-01`, -1).slice(0, 7);
  const months = [addDays(`${lastMonth}-01`, -1).slice(0, 7), lastMonth];
  await prisma.monthlyBadge.createMany({
    data: months.map((month) => ({
      userId: partner,
      month,
      challengeKey: monthlyChallenge(month).key,
      earnedAt: new Date(`${month}-25T12:00:00Z`),
    })),
  });
  await prisma.gemTransaction.createMany({
    data: months.map((month, i) => ({
      userId: partner,
      amount: MONTHLY_GEMS,
      reason: "MONTHLY_CHALLENGE" as const,
      sourceKey: monthlyKey(month),
      day: `${month}-25`,
      balanceAfter: MONTHLY_GEMS * (i + 1),
      createdAt: new Date(`${month}-25T12:00:00Z`),
    })),
  });
  await prisma.user.update({ where: { id: partner }, data: { gems: MONTHLY_GEMS * months.length } });
}

/** Refuse to wipe a database that holds real learners, unless explicitly forced. */
async function assertSafeToWipe() {
  const real = await prisma.user.count({
    where: {
      NOT: [{ email: DEMO_EMAIL }, { email: { endsWith: "@example.com" } }, { email: { endsWith: "@example.test" } }],
    },
  });
  if (real > 0 && process.env.SEED_FORCE !== "1") {
    throw new Error(
      `Refusing to seed: the database has ${real} real account(s) and seeding wipes everything. ` +
        "Set SEED_FORCE=1 if you really mean it.",
    );
  }
}

async function main() {
  const now = new Date();
  const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  const withDemo = process.env.SEED_DEMO_DATA !== "false";
  const course = loadCourseFile(COURSE_FILE);

  await assertSafeToWipe();
  await wipe();
  await syncCourseStructure(prisma, course);

  const demo = withDemo ? await seedDemoLearner(now, timezone) : null;
  // Reviewed content is imported without a reviewer: the files keep no reviewer, each row's
  // reviewNote says who reviewed it, and the demo learner must not show up as its reviewer.
  const verbTables = await importVerbTables(prisma, course, CONTENT_DIR);
  const reviewed = await importApprovedExercises(prisma, CONTENT_DIR);
  const stories = await importStories(prisma, course, CONTENT_DIR);
  if (demo) await seedDemoRewards(demo, now, timezone);
  // Rivals and the demo's follows come before its achievements, which count what it follows (Friendly).
  const rivalIds = withDemo ? await seedRivals(now) : [];
  if (demo) await seedFriends(demo, rivalIds, now);
  if (demo) await seedFriendStreaks(demo, rivalIds, now, timezone);
  if (demo) await seedDemoAchievements(demo, now, timezone);

  // Anything without reviewed content starts life as stub drafts in the Studio review queue.
  const { drafts } = await generateDraftsForEmptyLessons(prisma, course);

  if (demo) await seedLeague(demo, rivalIds, now);

  const approved = await prisma.exercise.count({ where: { status: "APPROVED" } });
  const patterns = await prisma.grammarPattern.count();
  console.log(`Seeded: ${approved} approved exercises (${reviewed.size} skills), ${drafts} drafts awaiting review.`);
  console.log(`Grammar: ${patterns} patterns, ${verbTables} approved verb tables. Stories: ${stories.added}.`);
  if (withDemo) console.log(`Demo login: ${DEMO_EMAIL} / ${DEMO_PASSWORD}`);
  else
    console.log(
      "Content only (SEED_DEMO_DATA=false). Make yourself a reviewer: npm run user:make-reviewer -- --email you@example.org",
    );
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
