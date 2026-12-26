import { describe, expect, it } from "vitest";
import { streakNoticeFor, streakNoticeMessage } from "./streak-notice";

const today = "2026-12-10";
const base = { currentStreak: 10, lastStreakDay: "2026-12-07", streakBrokenOn: null, streakFreezes: 0 };

describe("streakNoticeFor", () => {
  it("reports a freeze that covered yesterday", () => {
    const state = { ...base, lastStreakDay: "2026-12-09" };
    expect(streakNoticeFor(state, today, ["2026-12-09"], 0)).toEqual({ kind: "frozen", days: 1 });
  });

  it("counts a run of consecutive frozen days ending yesterday, even past two", () => {
    const state = { ...base, lastStreakDay: "2026-12-09" };
    const frozen = ["2026-12-07", "2026-12-08", "2026-12-09"];
    expect(streakNoticeFor(state, today, frozen, 0)).toEqual({ kind: "frozen", days: 3 });
  });

  it("says nothing once a lesson has been done today", () => {
    const state = { ...base, lastStreakDay: today };
    expect(streakNoticeFor(state, today, ["2026-12-09"], 0)).toBeNull();
  });

  it("says nothing when yesterday was not frozen", () => {
    const state = { ...base, lastStreakDay: "2026-12-09" };
    expect(streakNoticeFor(state, today, ["2026-12-05"], 0)).toBeNull();
  });

  it("reports an ended streak with the days missed and the freezes kept", () => {
    const state = { ...base, streakBrokenOn: today, streakFreezes: 2 };
    expect(streakNoticeFor(state, today, [], 0)).toEqual({ kind: "ended", length: 10, missedDays: 2, freezesKept: 2 });
  });

  it("does not count a freeze bought after the break as one the learner had", () => {
    const state = { ...base, streakBrokenOn: today, streakFreezes: 1 };
    expect(streakNoticeFor(state, today, [], 1)).toMatchObject({ kind: "ended", freezesKept: 0 });
  });

  it("ignores a break judged on an earlier day, and a streak of zero", () => {
    expect(streakNoticeFor({ ...base, streakBrokenOn: "2026-12-09" }, today, [], 0)).toBeNull();
    expect(streakNoticeFor({ ...base, currentStreak: 0, streakBrokenOn: today }, today, [], 0)).toBeNull();
  });
});

describe("streakNoticeMessage", () => {
  it("words the frozen notice for one and several days", () => {
    expect(streakNoticeMessage({ kind: "frozen", days: 1 }, 7)).toBe(
      "A streak freeze saved your 7-day streak yesterday. Finish a lesson today to keep it going.",
    );
    expect(streakNoticeMessage({ kind: "frozen", days: 2 }, 7)).toBe(
      "A streak freeze saved your streak for the last 2 days. Finish a lesson today to keep it going.",
    );
  });

  it("words the ended notice for none, one, two and several freezes kept", () => {
    const ended = (missedDays: number, freezesKept: number) =>
      streakNoticeMessage({ kind: "ended", length: 10, missedDays, freezesKept }, 0);
    expect(ended(1, 0)).toBe("Your 10-day streak ended. A streak freeze from the shop protects a missed day.");
    expect(ended(1, 1)).toBe(
      "Your 10-day streak ended. You missed 1 day and had 1 freeze. Freezes are only used when they can save the streak, so it is still yours.",
    );
    expect(ended(3, 2)).toBe(
      "Your 10-day streak ended. You missed 3 days and had 2 freezes. Freezes are only used when they can save the streak, so both are still yours.",
    );
    expect(ended(5, 3)).toContain("so they are still yours.");
  });
});
