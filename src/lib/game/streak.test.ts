import { describe, expect, it } from "vitest";
import {
  addDays,
  applyLessonToStreak,
  dayKey,
  dayKeyDaysAgo,
  daysBetween,
  instantOnDayAgo,
  startOfLocalDay,
  withinToday,
  settleStreak,
  trailingFrozenDays,
  visibleStreak,
  type FreezeState,
} from "./streak";

describe("dayKey", () => {
  it("uses the user's timezone to decide the calendar day", () => {
    const instant = new Date("2026-11-07T20:30:00Z");
    expect(dayKey(instant, "UTC")).toBe("2026-11-07");
    expect(dayKey(instant, "Asia/Manila")).toBe("2026-11-08"); // UTC+8
    expect(dayKey(instant, "America/Los_Angeles")).toBe("2026-11-07");
  });

  it("falls back to UTC for an invalid timezone", () => {
    expect(dayKey(new Date("2026-11-07T23:00:00Z"), "Not/AZone")).toBe("2026-11-07");
  });
});

describe("addDays", () => {
  it("moves across month boundaries", () => {
    expect(addDays("2026-10-31", 1)).toBe("2026-11-01");
    expect(addDays("2026-03-01", -1)).toBe("2026-02-28");
  });
});

describe("dayKeyDaysAgo", () => {
  it("is today's key at zero days ago", () => {
    const now = new Date("2026-11-07T20:30:00Z");
    expect(dayKeyDaysAgo(now, 0, "Asia/Manila")).toBe("2026-11-08");
  });

  it("steps back by calendar days when the clocks go back, even late in the evening", () => {
    // 23:30 EST on Nov 14, 2026: DST ended Nov 1, a 25-hour day, so 13 and 14 "24-hour days" ago
    // both fall on Nov 1 local time.
    const now = new Date("2026-11-15T04:30:00Z");
    expect(dayKey(now, "America/New_York")).toBe("2026-11-14");
    const keys = Array.from({ length: 21 }, (_, daysAgo) => dayKeyDaysAgo(now, daysAgo, "America/New_York"));
    expect(new Set(keys).size).toBe(keys.length);
    keys.forEach((key, daysAgo) => expect(key).toBe(addDays("2026-11-14", -daysAgo)));
  });

  it("steps back by calendar days when the clocks go forward", () => {
    // 00:30 EDT on Mar 20, 2026: DST began Mar 8, a 23-hour day.
    const now = new Date("2026-03-20T04:30:00Z");
    const keys = Array.from({ length: 21 }, (_, daysAgo) => dayKeyDaysAgo(now, daysAgo, "America/New_York"));
    expect(new Set(keys).size).toBe(keys.length);
    keys.forEach((key, daysAgo) => expect(key).toBe(addDays("2026-03-20", -daysAgo)));
  });
});

describe("instantOnDayAgo", () => {
  const DAY = 86_400_000;

  it("goes back by the requested minutes when that stays on the day", () => {
    const now = new Date("2026-11-20T06:00:00Z"); // 14:00 in Manila
    const at = instantOnDayAgo(now, 3, "Asia/Manila", 90);
    expect(at.getTime()).toBe(now.getTime() - 3 * DAY - 90 * 60_000);
    expect(dayKey(at, "Asia/Manila")).toBe("2026-11-17");
  });

  it("falls back to the day's own instant when the minutes cross midnight", () => {
    // 08:00 in Manila: ten hours earlier on that day is 22:00 the evening before, and an hour either way
    // is still the wrong day. A minute before the same time of day is the right one.
    const now = new Date("2026-11-20T00:00:00Z");
    const at = instantOnDayAgo(now, 3, "Asia/Manila", 600);
    expect(dayKey(at, "Asia/Manila")).toBe(dayKeyDaysAgo(now, 3, "Asia/Manila"));
    expect(at.getTime()).toBe(now.getTime() - 3 * DAY - 60_000);
  });

  it("lands on every calendar day across a DST change, never in the future", () => {
    const now = new Date("2026-11-15T04:30:00Z"); // 23:30 EST; the clocks went back on Nov 1
    for (let daysAgo = 0; daysAgo <= 21; daysAgo++) {
      for (const minutes of [1, 300, 600]) {
        const at = instantOnDayAgo(now, daysAgo, "America/New_York", minutes);
        expect(dayKey(at, "America/New_York")).toBe(dayKeyDaysAgo(now, daysAgo, "America/New_York"));
        expect(at <= now).toBe(true);
      }
    }
  });
});

describe("applyLessonToStreak", () => {
  it("starts a streak at 1", () => {
    expect(applyLessonToStreak({ currentStreak: 0, longestStreak: 0, lastStreakDay: null }, "2026-11-07")).toEqual({
      currentStreak: 1,
      longestStreak: 1,
      lastStreakDay: "2026-11-07",
      extended: true,
    });
  });

  it("does not double count a second lesson on the same day", () => {
    const s = applyLessonToStreak({ currentStreak: 4, longestStreak: 9, lastStreakDay: "2026-11-07" }, "2026-11-07");
    expect(s).toMatchObject({ currentStreak: 4, extended: false });
  });

  it("extends on consecutive days and tracks the longest", () => {
    const s = applyLessonToStreak({ currentStreak: 9, longestStreak: 9, lastStreakDay: "2026-11-06" }, "2026-11-07");
    expect(s).toMatchObject({ currentStreak: 10, longestStreak: 10, extended: true });
  });

  it("resets after a missed day", () => {
    const s = applyLessonToStreak({ currentStreak: 12, longestStreak: 30, lastStreakDay: "2026-11-04" }, "2026-11-07");
    expect(s).toMatchObject({ currentStreak: 1, longestStreak: 30, extended: true });
  });
});

describe("applyLessonToStreak with a timezone change", () => {
  it("keeps the streak when today is before lastStreakDay", () => {
    const state = { currentStreak: 10, longestStreak: 12, lastStreakDay: "2026-12-29" };
    expect(applyLessonToStreak(state, "2026-12-28")).toEqual({ ...state, extended: false });
  });
});

describe("visibleStreak", () => {
  it("is still alive if the last lesson was yesterday", () => {
    expect(visibleStreak({ currentStreak: 5, lastStreakDay: "2026-11-06" }, "2026-11-07")).toBe(5);
  });

  it("shows zero once a full day has been missed", () => {
    expect(visibleStreak({ currentStreak: 5, lastStreakDay: "2026-11-05" }, "2026-11-07")).toBe(0);
  });
});

describe("daysBetween", () => {
  it("counts calendar days across month and year boundaries", () => {
    expect(daysBetween("2026-12-08", "2026-12-08")).toBe(0);
    expect(daysBetween("2026-12-30", "2027-01-02")).toBe(3);
    expect(daysBetween("2026-02-27", "2026-03-01")).toBe(2);
  });

  it("is negative when `to` is earlier", () => {
    expect(daysBetween("2026-12-10", "2026-12-08")).toBe(-2);
  });
});

describe("trailingFrozenDays", () => {
  it("counts the run ending yesterday", () => {
    expect(trailingFrozenDays(["2026-12-06", "2026-12-07", "2026-12-08"], "2026-12-08")).toBe(3);
  });

  it("is 0 when yesterday was not frozen", () => {
    expect(trailingFrozenDays(["2026-12-06"], "2026-12-08")).toBe(0);
    expect(trailingFrozenDays([], "2026-12-08")).toBe(0);
  });

  it("stops at a gap", () => {
    expect(trailingFrozenDays(["2026-12-05", "2026-12-07", "2026-12-08"], "2026-12-08")).toBe(2);
  });
});

describe("settleStreak", () => {
  const held = (over: Partial<FreezeState> = {}): FreezeState => ({
    currentStreak: 10,
    longestStreak: 12,
    lastStreakDay: "2026-12-07",
    streakFreezes: 1,
    streakBrokenOn: null,
    ...over,
  });

  it("does nothing when nothing is missed yet", () => {
    expect(settleStreak(held(), "2026-12-07")).toEqual({ kind: "none" });
    expect(settleStreak(held(), "2026-12-08")).toEqual({ kind: "none" });
  });

  it("does nothing without a streak", () => {
    expect(settleStreak(held({ currentStreak: 0 }), "2026-12-20")).toEqual({ kind: "none" });
    expect(settleStreak(held({ lastStreakDay: null }), "2026-12-20")).toEqual({ kind: "none" });
  });

  it("bridges one missed day with one freeze", () => {
    expect(settleStreak(held(), "2026-12-09")).toEqual({
      kind: "bridged",
      frozenDays: ["2026-12-08"],
      state: held({ lastStreakDay: "2026-12-08", streakFreezes: 0 }),
    });
  });

  it("bridges two missed days with two freezes", () => {
    expect(settleStreak(held({ streakFreezes: 2 }), "2026-12-10")).toEqual({
      kind: "bridged",
      frozenDays: ["2026-12-08", "2026-12-09"],
      state: held({ lastStreakDay: "2026-12-09", streakFreezes: 0 }),
    });
  });

  it("never partly bridges: three missed days with two freezes ends the streak and keeps both", () => {
    expect(settleStreak(held({ streakFreezes: 2 }), "2026-12-11")).toEqual({
      kind: "broken",
      missedDays: 3,
      state: held({ streakFreezes: 2, streakBrokenOn: "2026-12-11" }),
    });
  });

  it("a gap already judged broken stays broken when freezes are added", () => {
    const first = settleStreak(held({ streakFreezes: 0 }), "2026-12-09");
    if (first.kind !== "broken") throw new Error("expected broken");
    expect(first.state.streakBrokenOn).toBe("2026-12-09");
    expect(settleStreak({ ...first.state, streakFreezes: 1 }, "2026-12-09")).toEqual({ kind: "none" });
    expect(settleStreak({ ...first.state, streakFreezes: 1 }, "2026-12-10")).toEqual({ kind: "none" });
  });

  it("a freeze held before the day ends covers it", () => {
    // Tuesday: nothing is judged yet, so a freeze bought now is still held on Wednesday.
    expect(settleStreak(held({ streakFreezes: 0 }), "2026-12-08")).toEqual({ kind: "none" });
    expect(settleStreak(held({ streakFreezes: 1 }), "2026-12-09")).toMatchObject({
      kind: "bridged",
      frozenDays: ["2026-12-08"],
    });
  });

  it("keeps the freeze when two days were missed and only one is held", () => {
    expect(settleStreak(held({ streakFreezes: 1 }), "2026-12-10")).toEqual({
      kind: "broken",
      missedDays: 2,
      state: held({ streakFreezes: 1, streakBrokenOn: "2026-12-10" }),
    });
  });

  it("continues a bridged streak with the next lesson", () => {
    const settled = settleStreak(held(), "2026-12-09");
    if (settled.kind !== "bridged") throw new Error("expected bridged");
    expect(applyLessonToStreak(settled.state, "2026-12-09")).toMatchObject({ currentStreak: 11, extended: true });
  });

  it("counts calendar days across the end of DST", () => {
    const today = dayKey(new Date("2026-11-02T05:30:00Z"), "America/New_York");
    expect(today).toBe("2026-11-02");
    expect(settleStreak(held({ lastStreakDay: "2026-10-31" }), today)).toMatchObject({
      kind: "bridged",
      frozenDays: ["2026-11-01"],
    });
  });

  it("counts calendar days across the start of DST", () => {
    const monday = dayKey(new Date("2027-03-15T04:10:00Z"), "America/New_York");
    expect(monday).toBe("2027-03-15");
    expect(settleStreak(held({ lastStreakDay: "2027-03-13" }), monday)).toMatchObject({
      kind: "bridged",
      frozenDays: ["2027-03-14"],
    });
    const sunday = dayKey(new Date("2027-03-15T03:30:00Z"), "America/New_York");
    expect(sunday).toBe("2027-03-14");
    expect(settleStreak(held({ lastStreakDay: "2027-03-13" }), sunday)).toEqual({ kind: "none" });
  });

  it("treats a day skipped by an eastward timezone change as missed", () => {
    const instant = new Date("2026-12-29T04:00:00Z");
    const today = dayKey(instant, "Asia/Manila");
    expect(today).toBe("2026-12-29");
    expect(dayKey(instant, "America/Los_Angeles")).toBe("2026-12-28");
    expect(settleStreak(held({ lastStreakDay: "2026-12-27" }), today)).toMatchObject({
      kind: "bridged",
      frozenDays: ["2026-12-28"],
    });
    expect(settleStreak(held({ lastStreakDay: "2026-12-27", streakFreezes: 0 }), today)).toMatchObject({
      kind: "broken",
      missedDays: 1,
    });
  });

  it("does nothing when today is before lastStreakDay", () => {
    expect(settleStreak(held({ lastStreakDay: "2026-12-29" }), "2026-12-28")).toEqual({ kind: "none" });
  });

  it("is idempotent: settling a bridged state again returns none", () => {
    const first = settleStreak(held({ streakFreezes: 2 }), "2026-12-10");
    if (first.kind !== "bridged") throw new Error("expected bridged");
    expect(settleStreak(first.state, "2026-12-10")).toEqual({ kind: "none" });
  });
});

describe("startOfLocalDay", () => {
  it("is the first instant of the local day", () => {
    const now = new Date("2026-12-26T00:00:30+08:00"); // Manila, just after midnight
    const start = startOfLocalDay(now, "Asia/Manila");
    expect(start.toISOString()).toBe("2026-12-25T16:00:00.000Z");
    expect(dayKey(new Date(start.getTime() - 1), "Asia/Manila")).toBe("2026-12-25");
  });
});

describe("withinToday", () => {
  const MAX = 10 * 60_000;

  it("is exactly the offset before now when the day has room", () => {
    const now = new Date("2026-12-26T15:00:00+08:00");
    expect(withinToday(now, "Asia/Manila", 5 * 60_000, MAX).getTime()).toBe(now.getTime() - 5 * 60_000);
  });

  it("stays on today, in order, when now is seconds after local midnight", () => {
    const now = new Date("2026-12-26T00:00:30+08:00");
    const offsets = [9 * 60_000, 5 * 60_000, 3 * 60_000, 60_000, 0];
    const stamps = offsets.map((o) => withinToday(now, "Asia/Manila", o, MAX));
    for (const s of stamps) expect(dayKey(s, "Asia/Manila")).toBe("2026-12-26");
    for (let i = 1; i < stamps.length; i++) expect(stamps[i]!.getTime()).toBeGreaterThan(stamps[i - 1]!.getTime());
    expect(stamps.at(-1)!.getTime()).toBeLessThanOrEqual(now.getTime());
  });
});
