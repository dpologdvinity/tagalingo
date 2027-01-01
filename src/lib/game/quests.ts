/**
 * Daily quests: the pool, the per-day selection and the progress arithmetic. Pure; the server
 * (`src/server/quests.ts`) loads the rows and pays claims through the gem ledger.
 *
 * Each metric is computed for the learner's current local day from rows the app already writes:
 *   - sessions         LessonAttempt, COMPLETED, any session kind (`SESSION_KINDS`: lessons, practice, Legendary)
 *   - lessons          the same with kind LESSON
 *   - perfectLessons   kind LESSON, COMPLETED, mistakes = 0
 *   - xp               sum of XpEvent.amount (createdAt on the day)
 *   - listeningCorrect distinct (attemptId, exerciseId) of correct AttemptAnswer rows on listen_select exercises
 *   - grammarCorrect   the same, for exercises with at least one ExercisePattern row
 *
 * "On the day" is decided by bucketing each instant with `dayKey` in the learner's timezone, never by
 * computing midnight, so DST days of 23 or 25 hours need no special case.
 */
import { hash } from "@/lib/random";
import { dayKey } from "./streak";

/** Quest difficulty tiers, in display order; a learner gets one quest per tier each day. */
export const QUEST_TIERS = ["easy", "medium", "hard"] as const;
export type QuestTier = (typeof QUEST_TIERS)[number];

/** What a quest measures. */
export type QuestMetric = "sessions" | "lessons" | "perfectLessons" | "xp" | "listeningCorrect" | "grammarCorrect";

/** Gems paid for claiming a quest of each tier. */
export const QUEST_GEMS: Record<QuestTier, number> = { easy: 5, medium: 10, hard: 15 };

/** A quest definition; `title` is learner-facing copy. */
export type QuestDef = { key: string; tier: QuestTier; metric: QuestMetric; target: number; title: string };

/** Every quest that can be drawn. Targets are tunable. */
export const QUEST_POOL = [
  { key: "finish_session", tier: "easy", metric: "sessions", target: 1, title: "Finish a lesson or practice session" },
  { key: "earn_xp_15", tier: "easy", metric: "xp", target: 15, title: "Earn 15 XP" },
  { key: "listen_1", tier: "easy", metric: "listeningCorrect", target: 1, title: "Get a listening exercise right" },
  { key: "lessons_2", tier: "medium", metric: "lessons", target: 2, title: "Complete 2 lessons" },
  { key: "earn_xp_30", tier: "medium", metric: "xp", target: 30, title: "Earn 30 XP" },
  { key: "grammar_3", tier: "medium", metric: "grammarCorrect", target: 3, title: "Get 3 grammar drills right" },
  { key: "listen_2", tier: "medium", metric: "listeningCorrect", target: 2, title: "Get 2 listening exercises right" },
  {
    key: "perfect_lesson",
    tier: "hard",
    metric: "perfectLessons",
    target: 1,
    title: "Finish a lesson with no mistakes",
  },
  { key: "lessons_3", tier: "hard", metric: "lessons", target: 3, title: "Complete 3 lessons" },
  { key: "earn_xp_50", tier: "hard", metric: "xp", target: 50, title: "Earn 50 XP" },
  { key: "grammar_6", tier: "hard", metric: "grammarCorrect", target: 6, title: "Get 6 grammar drills right" },
] as const satisfies readonly QuestDef[];

/** The key of any quest in the pool. */
export type QuestKey = (typeof QUEST_POOL)[number]["key"];

/**
 * How far back the server loads rows: a local day never started more than 26 hours ago, so 48 hours
 * always contains today; rows are then bucketed by `tallyDayActivity`.
 */
export const QUEST_WINDOW_MS = 48 * 3_600_000;

/** Today's value of every metric. */
export type DayActivity = Record<QuestMetric, number>;

/**
 * Today's three quests: one per tier, picked by a stable hash so the set never changes under the
 * learner mid-day and doesn't depend on their progress.
 */
export function dailyQuests(userId: string, day: string): QuestDef[] {
  return QUEST_TIERS.map((tier) => {
    const pool = QUEST_POOL.filter((q) => q.tier === tier);
    return pool[hash(`${userId}:${day}:${tier}`) % pool.length]!;
  });
}

/** Attempt kinds that are learning sessions, counted by the session quests. Tests (placement, checkpoint, test-out) aren't. */
export const SESSION_KINDS = ["LESSON", "PRACTICE", "LEGENDARY"] as const;
export type SessionKind = (typeof SESSION_KINDS)[number];
export const isSessionKind = (kind: string): kind is SessionKind => (SESSION_KINDS as readonly string[]).includes(kind);

/**
 * Rows loaded for the quest window. The pure tally trusts the caller to pre-filter: `attempts` are the
 * learner's own `COMPLETED` attempts, `answers` are `correct = true` rows of the learner's own attempts
 * (flagged by exercise kind), and `xpEvents` are the learner's own.
 */
export type ActivityRows = {
  xpEvents: { amount: number; createdAt: Date }[];
  attempts: { kind: SessionKind; mistakes: number; completedAt: Date }[];
  answers: { attemptId: string; exerciseId: string; createdAt: Date; listening: boolean; grammar: boolean }[];
};

/** Reduce `rows` to the metrics for local day `today` in `timeZone`. */
export function tallyDayActivity(rows: ActivityRows, today: string, timeZone: string): DayActivity {
  const onDay = (instant: Date) => dayKey(instant, timeZone) === today;
  const attempts = rows.attempts.filter((a) => onDay(a.completedAt));
  const lessons = attempts.filter((a) => a.kind === "LESSON");

  // A retried exercise is re-queued inside one attempt: count it once per attempt.
  const listening = new Set<string>();
  const grammar = new Set<string>();
  for (const a of rows.answers) {
    if (!onDay(a.createdAt)) continue;
    const id = `${a.attemptId}:${a.exerciseId}`;
    if (a.listening) listening.add(id);
    if (a.grammar) grammar.add(id);
  }

  return {
    sessions: attempts.length,
    lessons: lessons.length,
    perfectLessons: lessons.filter((a) => a.mistakes === 0).length,
    xp: rows.xpEvents.filter((e) => onDay(e.createdAt)).reduce((sum, e) => sum + e.amount, 0),
    listeningCorrect: listening.size,
    grammarCorrect: grammar.size,
  };
}

/** Progress toward `quest`, clamped to its target. */
export function questProgress(quest: QuestDef, activity: DayActivity): { progress: number; complete: boolean } {
  const progress = Math.min(activity[quest.metric], quest.target);
  return { progress, complete: progress >= quest.target };
}

/** Narrow an untrusted value (a form field) to a known quest key. */
export function isQuestKey(value: unknown): value is QuestKey {
  return QUEST_POOL.some((q) => q.key === value);
}
