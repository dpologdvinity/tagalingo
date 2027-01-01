import { describe, expect, it } from "vitest";
import {
  QUEST_GEMS,
  QUEST_POOL,
  QUEST_TIERS,
  QUEST_WINDOW_MS,
  dailyQuests,
  isQuestKey,
  questProgress,
  isSessionKind,
  tallyDayActivity,
  type ActivityRows,
  type DayActivity,
} from "./quests";

const empty: ActivityRows = { xpEvents: [], attempts: [], answers: [] };
const zero: DayActivity = {
  sessions: 0,
  lessons: 0,
  perfectLessons: 0,
  xp: 0,
  listeningCorrect: 0,
  grammarCorrect: 0,
};

const attempt = (kind: "LESSON" | "PRACTICE", mistakes: number, completedAt: string) => ({
  kind,
  mistakes,
  completedAt: new Date(completedAt),
});
const answer = (
  attemptId: string,
  exerciseId: string,
  createdAt: string,
  flags: { l?: boolean; g?: boolean } = {},
) => ({
  attemptId,
  exerciseId,
  createdAt: new Date(createdAt),
  listening: flags.l ?? false,
  grammar: flags.g ?? false,
});

describe("quest constants", () => {
  it("pins the pool, targets and rewards", () => {
    expect(QUEST_TIERS).toEqual(["easy", "medium", "hard"]);
    expect(QUEST_GEMS).toEqual({ easy: 5, medium: 10, hard: 15 });
    expect(QUEST_WINDOW_MS).toBe(48 * 3_600_000);
    expect(QUEST_POOL.map((q) => [q.key, q.tier, q.metric, q.target, q.title])).toEqual([
      ["finish_session", "easy", "sessions", 1, "Finish a lesson or practice session"],
      ["earn_xp_15", "easy", "xp", 15, "Earn 15 XP"],
      ["listen_1", "easy", "listeningCorrect", 1, "Get a listening exercise right"],
      ["lessons_2", "medium", "lessons", 2, "Complete 2 lessons"],
      ["earn_xp_30", "medium", "xp", 30, "Earn 30 XP"],
      ["grammar_3", "medium", "grammarCorrect", 3, "Get 3 grammar drills right"],
      ["listen_2", "medium", "listeningCorrect", 2, "Get 2 listening exercises right"],
      ["perfect_lesson", "hard", "perfectLessons", 1, "Finish a lesson with no mistakes"],
      ["lessons_3", "hard", "lessons", 3, "Complete 3 lessons"],
      ["earn_xp_50", "hard", "xp", 50, "Earn 50 XP"],
      ["grammar_6", "hard", "grammarCorrect", 6, "Get 6 grammar drills right"],
    ]);
  });

  it("every tier has at least two quests", () => {
    for (const tier of QUEST_TIERS) expect(QUEST_POOL.filter((q) => q.tier === tier).length).toBeGreaterThanOrEqual(2);
  });
});

describe("dailyQuests", () => {
  it("is deterministic and has one quest per tier", () => {
    const a = dailyQuests("user-1", "2026-12-08");
    expect(dailyQuests("user-1", "2026-12-08")).toEqual(a);
    expect(a.map((q) => q.tier)).toEqual([...QUEST_TIERS]);
  });

  it("varies across users and days", () => {
    const seen = new Set<string>();
    for (let u = 0; u < 50; u++) {
      for (let d = 1; d <= 30; d++) {
        for (const q of dailyQuests(`user-${u}`, `2026-11-${String(d).padStart(2, "0")}`)) seen.add(q.key);
      }
    }
    expect([...seen].sort()).toEqual(QUEST_POOL.map((q) => q.key).sort());
  });
});

describe("tallyDayActivity", () => {
  it("buckets by the learner's local day", () => {
    const rows: ActivityRows = {
      ...empty,
      xpEvents: [
        { amount: 7, createdAt: new Date("2026-12-09T15:59:00Z") }, // 23:59 on the 9th in Manila
        { amount: 11, createdAt: new Date("2026-12-09T16:01:00Z") }, // 00:01 on the 10th
      ],
    };
    expect(tallyDayActivity(rows, "2026-12-10", "Asia/Manila").xp).toBe(11);
  });

  it("handles a 25-hour DST day", () => {
    const rows: ActivityRows = {
      ...empty,
      xpEvents: [
        { amount: 4, createdAt: new Date("2026-11-01T04:30:00Z") }, // 00:30 EDT
        { amount: 6, createdAt: new Date("2026-11-02T04:30:00Z") }, // 23:30 EST
        { amount: 100, createdAt: new Date("2026-11-02T05:30:00Z") }, // next day
      ],
    };
    expect(tallyDayActivity(rows, "2026-11-01", "America/New_York").xp).toBe(10);
  });

  it("counts a Legendary run as a session but not as a lesson", () => {
    const at = new Date("2026-12-10T04:00:00Z");
    const rows: ActivityRows = {
      ...empty,
      attempts: [
        { kind: "LEGENDARY", mistakes: 0, completedAt: at },
        { kind: "LESSON", mistakes: 0, completedAt: at },
      ],
    };
    expect(tallyDayActivity(rows, "2026-12-10", "UTC")).toMatchObject({ sessions: 2, lessons: 1, perfectLessons: 1 });
  });

  it("treats lessons, practice and Legendary runs as sessions, and tests as not", () => {
    expect(["LESSON", "PRACTICE", "LEGENDARY"].every(isSessionKind)).toBe(true);
    expect(["PLACEMENT", "CHECKPOINT", "TESTOUT"].some(isSessionKind)).toBe(false);
  });

  it("counts a retried exercise once per attempt", () => {
    const rows: ActivityRows = {
      ...empty,
      answers: [
        answer("a1", "e1", "2026-12-08T10:00:00Z", { l: true }),
        answer("a1", "e1", "2026-12-08T10:01:00Z", { l: true }),
        answer("a1", "e2", "2026-12-08T10:02:00Z", { g: true }),
      ],
    };
    expect(tallyDayActivity(rows, "2026-12-08", "UTC")).toMatchObject({ listeningCorrect: 1, grammarCorrect: 1 });
  });

  it("counts the same exercise in two attempts twice", () => {
    const rows: ActivityRows = {
      ...empty,
      answers: [
        answer("a1", "e1", "2026-12-08T10:00:00Z", { l: true }),
        answer("a2", "e1", "2026-12-08T11:00:00Z", { l: true }),
      ],
    };
    expect(tallyDayActivity(rows, "2026-12-08", "UTC").listeningCorrect).toBe(2);
  });

  it("lessons count only LESSON attempts; sessions count both", () => {
    const rows: ActivityRows = {
      ...empty,
      attempts: [attempt("LESSON", 1, "2026-12-08T10:00:00Z"), attempt("PRACTICE", 0, "2026-12-08T11:00:00Z")],
    };
    expect(tallyDayActivity(rows, "2026-12-08", "UTC")).toMatchObject({ sessions: 2, lessons: 1 });
  });

  it("perfectLessons needs mistakes 0", () => {
    const rows: ActivityRows = {
      ...empty,
      attempts: [
        attempt("LESSON", 0, "2026-12-08T10:00:00Z"),
        attempt("LESSON", 2, "2026-12-08T11:00:00Z"),
        attempt("PRACTICE", 0, "2026-12-08T12:00:00Z"),
      ],
    };
    expect(tallyDayActivity(rows, "2026-12-08", "UTC").perfectLessons).toBe(1);
  });

  it("is all zeros for no rows", () => {
    expect(tallyDayActivity(empty, "2026-12-08", "UTC")).toEqual(zero);
  });
});

describe("questProgress", () => {
  const quest = QUEST_POOL.find((q) => q.key === "lessons_3")!;

  it("clamps and completes at the target", () => {
    expect(questProgress(quest, { ...zero, lessons: 2 })).toEqual({ progress: 2, complete: false });
    expect(questProgress(quest, { ...zero, lessons: quest.target })).toEqual({
      progress: quest.target,
      complete: true,
    });
    expect(questProgress(quest, { ...zero, lessons: 9 })).toEqual({ progress: quest.target, complete: true });
  });
});

describe("isQuestKey", () => {
  it("rejects unknown keys", () => {
    expect(isQuestKey("earn_xp_15")).toBe(true);
    expect(isQuestKey("nope")).toBe(false);
    expect(isQuestKey(3)).toBe(false);
    expect(isQuestKey(undefined)).toBe(false);
  });
});
