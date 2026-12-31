/**
 * Gem earning rules: pure functions that decide which ledger credits a lesson or a streak earns.
 *
 * Anti-farming bounds (spec §1): every credit carries an idempotency key (`sourceKey`) and a key
 * that is already in the ledger pays nothing, so a lesson pays once per local day and a perfect run
 * once per lesson per day. All lesson credits of a day together are capped at
 * `GEM_RULES.lessonDailyCap`. Practice and spaced review earn nothing directly. Streak milestones
 * pay once ever, never again after a streak is lost and rebuilt.
 *
 * The server (`src/server/gems.ts`) turns these credits into ledger rows inside a transaction.
 */

/** Why a ledger row exists. Mirrors the Prisma `GemReason` enum (as `Affix` mirrors `VerbAffix`). */
export type GemReason =
  | "LESSON"
  | "PERFECT_LESSON"
  | "QUEST"
  | "STREAK_MILESTONE"
  | "STREAK_FREEZE"
  | "HEART_REFILL"
  | "ACHIEVEMENT"
  | "LEAGUE"
  | "XP_BOOST"
  | "CHECKPOINT"
  | "MONTHLY_CHALLENGE";

/** Learner-facing label for each ledger reason (the shop's "Recent gems" list). */
export const GEM_REASON_LABEL: Record<GemReason, string> = {
  LESSON: "Lesson complete",
  PERFECT_LESSON: "Perfect lesson",
  QUEST: "Daily quest",
  STREAK_MILESTONE: "Streak milestone",
  STREAK_FREEZE: "Bought a streak freeze",
  HEART_REFILL: "Bought a heart refill",
  ACHIEVEMENT: "Achievement unlocked",
  LEAGUE: "League podium",
  XP_BOOST: "Bought Double XP",
  CHECKPOINT: "Unit checkpoint",
  MONTHLY_CHALLENGE: "Monthly challenge",
};

/** Tunable earning numbers. Pinned by a test so a change is deliberate. */
export const GEM_RULES = { lesson: 5, perfect: 3, lessonDailyCap: 40 } as const;

/** Gems for passing a unit's checkpoint the first time. Outside the daily lesson cap: it pays once per unit, ever. */
export const CHECKPOINT_GEMS = 20;

/** Streak lengths that pay a one-time bonus, ascending. */
export const STREAK_MILESTONES = [
  { days: 7, gems: 20 },
  { days: 30, gems: 75 },
  { days: 100, gems: 200 },
  { days: 365, gems: 500 },
] as const;

/** One ledger credit to write: `sourceKey` is the idempotency key. */
export type GemCredit = { reason: GemReason; sourceKey: string; amount: number; label: string };

/** Key for the lesson-complete credit of `lessonId` on local `day`. */
export const lessonKey = (lessonId: string, day: string): string => `lesson:${lessonId}:${day}`;
/** Key for the perfect-lesson credit of `lessonId` on local `day`. */
export const perfectKey = (lessonId: string, day: string): string => `perfect:${lessonId}:${day}`;
/** Key for the one-time checkpoint bonus of `unitId`. */
export const checkpointKey = (unitId: string): string => `checkpoint:${unitId}`;
/** Key for claiming quest `key` on local `day`. */
export const questKey = (day: string, key: string): string => `quest:${day}:${key}`;
/** Key for completing the challenge of local `month` ("YYYY-MM"), once per month. */
export const monthlyKey = (month: string): string => `monthly:${month}`;
/** Key for the streak milestone at `days` (once ever). */
export const milestoneKey = (days: number): string => `streak:${days}`;
/** Key for a shop purchase, unique per client request so a double submit charges once. */
export const purchaseKey = (requestId: string): string => `purchase:${requestId}`;

/**
 * Credits for completing a lesson. Drops keys already in `paidKeys` (`repeat` is true when the
 * lesson key itself was paid), then trims the last credit so `earnedToday` plus the credits stays
 * within the daily cap; zero-amount credits are dropped and `capped` says anything was trimmed.
 */
export function lessonGemCredits(input: {
  lessonId: string;
  day: string;
  mistakes: number;
  paidKeys: ReadonlySet<string>;
  earnedToday: number;
}): { credits: GemCredit[]; capped: boolean; repeat: boolean } {
  const { lessonId, day, mistakes, paidKeys, earnedToday } = input;
  const lesson = lessonKey(lessonId, day);
  const wanted: GemCredit[] = [
    { reason: "LESSON", sourceKey: lesson, amount: GEM_RULES.lesson, label: "Lesson complete" },
  ];
  if (mistakes === 0) {
    wanted.push({
      reason: "PERFECT_LESSON",
      sourceKey: perfectKey(lessonId, day),
      amount: GEM_RULES.perfect,
      label: "Perfect lesson",
    });
  }

  let room = Math.max(0, GEM_RULES.lessonDailyCap - earnedToday);
  let capped = false;
  const credits: GemCredit[] = [];
  for (const credit of wanted.filter((c) => !paidKeys.has(c.sourceKey))) {
    const amount = Math.min(credit.amount, room);
    if (amount < credit.amount) capped = true;
    room -= amount;
    if (amount > 0) credits.push({ ...credit, amount });
  }
  return { credits, capped, repeat: paidKeys.has(lesson) };
}

/** Milestones reached at `streak` (at or above the threshold) that haven't been paid yet. */
export function milestoneCredits(input: { streak: number; paidKeys: ReadonlySet<string> }): GemCredit[] {
  return STREAK_MILESTONES.filter((m) => m.days <= input.streak && !input.paidKeys.has(milestoneKey(m.days))).map(
    (m) => ({
      reason: "STREAK_MILESTONE",
      sourceKey: milestoneKey(m.days),
      amount: m.gems,
      label: `${m.days}-day streak milestone`,
    }),
  );
}

/** The one-time bonus for crowning a unit; the ledger drops it if `unitId` was already paid. */
export function checkpointCredit(unitId: string, unitTitle: string): GemCredit {
  return {
    reason: "CHECKPOINT",
    sourceKey: checkpointKey(unitId),
    amount: CHECKPOINT_GEMS,
    label: `Unit checkpoint: ${unitTitle}`,
  };
}
