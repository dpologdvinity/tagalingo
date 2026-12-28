import { describe, expect, it } from "vitest";
import { addDays } from "@/lib/game/streak";
import { REMINDER_LINES, reminderMessage, type ReminderContext } from "./copy";

const today = "2026-12-28";
const yesterday = addDays(today, -1);
const ctx = (streak: Partial<ReminderContext["streak"]>, extra: Partial<ReminderContext> = {}): ReminderContext => ({
  today,
  todayXp: 0,
  dailyGoalXp: 20,
  streak: {
    currentStreak: 12,
    longestStreak: 12,
    lastStreakDay: yesterday,
    streakFreezes: 0,
    streakBrokenOn: null,
    ...streak,
  },
  ...extra,
});

describe("reminderMessage", () => {
  it("says the streak is waiting when a freeze would cover today", () => {
    const m = reminderMessage(ctx({ streakFreezes: 1 }));
    expect(m.kind).toBe("covered");
    expect(m.body).toContain("Your 12-day streak is waiting.");
    expect(m.body).toContain("a streak freeze will cover it");
    // Never claims the streak is about to end when a freeze covers the day.
    expect(m.body).not.toMatch(/midnight|end/i);
  });

  it("is a streak-saver when no freeze covers today", () => {
    const m = reminderMessage(ctx({ streakFreezes: 0 }));
    expect(m.kind).toBe("saver");
    expect(m.body).toContain("No streak freeze covers today");
    expect(m.body).toContain("before midnight to keep your 12-day streak");
  });

  it("talks about the goal when today's lesson already kept the streak", () => {
    const m = reminderMessage(ctx({ lastStreakDay: today, currentStreak: 13 }, { todayXp: 12, dailyGoalXp: 30 }));
    expect(m.kind).toBe("goal");
    expect(m.body).toContain("Your 13-day streak is safe today.");
    expect(m.body).toContain("18 more XP reaches your daily goal.");
  });

  it("keeps the streak after a timezone change west makes today earlier than its last day", () => {
    const m = reminderMessage(ctx({ lastStreakDay: addDays(today, 1), currentStreak: 13 }));
    expect(m.kind).toBe("goal");
    expect(m.body).toContain("Your 13-day streak is safe today.");
  });

  it("invites a fresh start without a streak", () => {
    for (const streak of [
      { currentStreak: 0, lastStreakDay: null },
      { currentStreak: 5, lastStreakDay: addDays(today, -4), streakFreezes: 0 }, // ended, not yet settled
      { currentStreak: 5, lastStreakDay: addDays(today, -3), streakBrokenOn: addDays(today, -1) }, // ended
    ]) {
      const m = reminderMessage(ctx(streak));
      expect(m.kind).toBe("start");
      expect(m.body).toContain("A short lesson starts a new streak.");
      expect(m.body).not.toContain("-day streak");
    }
  });

  it("counts freezes the next settlement will spend on days already missed", () => {
    // Missed yesterday, not yet settled: two freezes become one after bridging, which still covers today.
    expect(reminderMessage(ctx({ lastStreakDay: addDays(today, -2), streakFreezes: 2 })).kind).toBe("covered");
    // One freeze bridges yesterday and none is left for today.
    const m = reminderMessage(ctx({ lastStreakDay: addDays(today, -2), streakFreezes: 1 }));
    expect(m.kind).toBe("saver");
    expect(m.body).toContain("12-day streak");
  });

  it("pairs a rotating Tagalog title with its English meaning", () => {
    const titles = new Set<string>();
    for (let i = 0; i < REMINDER_LINES.length; i++) {
      const m = reminderMessage(ctx({}, { today: addDays(today, i) }));
      const line = REMINDER_LINES.find((l) => l.tagalog === m.title);
      expect(line).toBeDefined();
      expect(m.body.startsWith(line!.english)).toBe(true);
      titles.add(m.title);
    }
    expect(titles.size).toBe(REMINDER_LINES.length);
    // The same day always gets the same line.
    expect(reminderMessage(ctx({})).title).toBe(reminderMessage(ctx({ streakFreezes: 2 })).title);
  });

  it("opens the learning path", () => {
    expect(reminderMessage(ctx({})).url).toBe("/learn");
  });
});
