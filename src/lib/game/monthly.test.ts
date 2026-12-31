import { describe, expect, it } from "vitest";
import { DAILY_GOALS } from "./goals";
import {
  MONTHLY_CHALLENGES,
  MONTHLY_GEMS,
  daysInMonth,
  daysLeftInMonth,
  monthKey,
  monthName,
  monthlyChallenge,
  monthlyProgress,
  tallyMonth,
  type MonthRows,
} from "./monthly";

describe("monthKey", () => {
  it("uses the learner's own calendar, not UTC", () => {
    // 03:00Z on New Year's Day is still 19:00 on 31 December in Los Angeles.
    const instant = new Date("2027-01-01T03:00:00Z");
    expect(monthKey(instant, "UTC")).toBe("2027-01");
    expect(monthKey(instant, "America/Los_Angeles")).toBe("2026-12");
    // 17:00Z on 31 December is already 01:00 on New Year's Day in Manila.
    expect(monthKey(new Date("2026-12-31T17:00:00Z"), "Asia/Manila")).toBe("2027-01");
    expect(monthKey(new Date("2026-12-31T15:59:59Z"), "Asia/Manila")).toBe("2026-12");
  });

  it("holds across DST changes at the start and end of a month", () => {
    // New York springs forward on 14 March 2027 and falls back on 7 November 2027.
    expect(monthKey(new Date("2027-04-01T03:59:00Z"), "America/New_York")).toBe("2027-03"); // 23:59 EDT on 31 March
    expect(monthKey(new Date("2027-04-01T04:00:00Z"), "America/New_York")).toBe("2027-04");
    expect(monthKey(new Date("2027-11-01T03:59:00Z"), "America/New_York")).toBe("2027-10"); // 23:59 EDT on 31 October
    expect(monthKey(new Date("2027-11-01T04:00:00Z"), "America/New_York")).toBe("2027-11");
    // London is on BST at the end of October 2027 (it falls back on the 31st itself, at 01:00 UTC).
    expect(monthKey(new Date("2027-10-31T23:30:00Z"), "Europe/London")).toBe("2027-10"); // 23:30 GMT
    expect(monthKey(new Date("2027-03-31T23:30:00Z"), "Europe/London")).toBe("2027-04"); // 00:30 BST on 1 April
  });

  it("falls back to UTC for an unknown timezone", () => {
    expect(monthKey(new Date("2027-01-01T03:00:00Z"), "Not/AZone")).toBe("2027-01");
  });
});

describe("days in and left in a month", () => {
  it("knows month lengths, including leap Februaries", () => {
    expect(daysInMonth("2026-12")).toBe(31);
    expect(daysInMonth("2027-02")).toBe(28);
    expect(daysInMonth("2028-02")).toBe(29);
    expect(daysInMonth("2027-04")).toBe(30);
  });

  it("counts today as a day left, so the last day shows 1", () => {
    expect(daysLeftInMonth("2026-12-01")).toBe(31);
    expect(daysLeftInMonth("2026-12-31")).toBe(1);
    expect(daysLeftInMonth("2028-02-28")).toBe(2);
    // A DST day is still one calendar day.
    expect(daysLeftInMonth("2027-03-14")).toBe(18);
  });

  it("names the month in English", () => {
    expect(monthName("2026-12")).toBe("December");
    expect(monthName("2027-01")).toBe("January");
  });
});

describe("monthlyChallenge", () => {
  it("rotates through every challenge, one per month, the same all month", () => {
    const months = ["2027-01", "2027-02", "2027-03", "2027-04"];
    const keys = months.map((m) => monthlyChallenge(m).key);
    expect(new Set(keys).size).toBe(MONTHLY_CHALLENGES.length);
    expect(monthlyChallenge("2027-01")).toBe(monthlyChallenge("2027-01"));
    // The rotation carries over the year boundary without repeating December's challenge in January.
    expect(monthlyChallenge("2026-12").key).not.toBe(monthlyChallenge("2027-01").key);
  });

  it("titles the challenge with the month", () => {
    const def = monthlyChallenge("2026-12");
    expect(def.title("2026-12")).toContain("December");
  });

  it("pins the targets and the reward, so a change is deliberate", () => {
    expect(Object.fromEntries(MONTHLY_CHALLENGES.map((c) => [c.key, c.target]))).toEqual({
      monthly_xp: 500,
      monthly_sessions: 30,
      monthly_goal_days: 20,
      monthly_quests: 30,
    });
    expect(MONTHLY_GEMS).toBe(100);
  });

  /**
   * A normal month: practising on 20 days of February (the shortest month), at the default daily goal, with two
   * sessions (a new lesson and a repeat, 10-20 XP each) and two daily quests claimed on each of those days.
   */
  it("every target is reachable in a normal month", () => {
    const defaultGoal = DAILY_GOALS.find((g) => g.label === "Regular")!.xp;
    const month = "2027-02";
    const days = Array.from({ length: 20 }, (_, i) => `${month}-${String(i + 1).padStart(2, "0")}`);
    const rows: MonthRows = {
      days: days.map((day) => ({ day, xp: 25, sessions: 2, goalMet: 25 >= defaultGoal })),
      questDays: days.flatMap((day) => [day, day]),
    };
    const activity = tallyMonth(rows, month);
    for (const def of MONTHLY_CHALLENGES) expect(monthlyProgress(def, activity).complete, def.key).toBe(true);
  });
});

describe("tallyMonth", () => {
  const rows: MonthRows = {
    days: [
      { day: "2026-11-30", xp: 40, sessions: 3, goalMet: true },
      { day: "2026-12-01", xp: 20, sessions: 1, goalMet: true },
      { day: "2026-12-15", xp: 5, sessions: 1, goalMet: false },
      { day: "2026-12-31", xp: 30, sessions: 2, goalMet: true },
      { day: "2027-01-01", xp: 50, sessions: 4, goalMet: true },
    ],
    questDays: ["2026-11-30", "2026-12-01", "2026-12-01", "2026-12-31", "2027-01-01"],
  };

  it("counts only the days of the month, from the first to the last", () => {
    expect(tallyMonth(rows, "2026-12")).toEqual({ xp: 55, sessions: 4, goalDays: 2, quests: 3 });
  });

  it("is all zeros for a month with nothing in it", () => {
    expect(tallyMonth(rows, "2026-10")).toEqual({ xp: 0, sessions: 0, goalDays: 0, quests: 0 });
  });
});

describe("monthlyProgress", () => {
  it("clamps progress to the target and says when it is complete", () => {
    const def = MONTHLY_CHALLENGES.find((c) => c.metric === "goalDays")!;
    expect(monthlyProgress(def, { xp: 0, sessions: 0, goalDays: 3, quests: 0 })).toEqual({
      progress: 3,
      complete: false,
    });
    expect(monthlyProgress(def, { xp: 0, sessions: 0, goalDays: 99, quests: 0 })).toEqual({
      progress: def.target,
      complete: true,
    });
  });
});
