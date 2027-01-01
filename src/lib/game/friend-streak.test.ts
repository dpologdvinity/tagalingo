import { describe, expect, it } from "vitest";
import {
  MAX_FRIEND_STREAKS,
  friendStreakDay,
  friendStreakStartDay,
  friendStreakSlotsFree,
  friendStreakStatus,
  settleFriendStreak,
  type FriendSide,
  type FriendStreakState,
} from "./friend-streak";

const side = (today: string, goalDays: string[] = []): FriendSide => ({ today, goalDays: new Set(goalDays) });
const state = (s: Partial<FriendStreakState> = {}): FriendStreakState => ({
  length: 0,
  lastDay: null,
  startDay: "2027-01-01",
  ...s,
});

describe("friendStreakStartDay", () => {
  it("starts on the earlier of the two friends' local days, so the day still running for one of them counts", () => {
    expect(friendStreakStartDay("2027-01-01", "2026-12-31")).toBe("2026-12-31");
    expect(friendStreakStartDay("2026-12-31", "2027-01-01")).toBe("2026-12-31");
    expect(friendStreakStartDay("2027-01-01", "2027-01-01")).toBe("2027-01-01");
  });
});

describe("settleFriendStreak", () => {
  it("counts a day once both friends reached their goal on it", () => {
    const out = settleFriendStreak(state(), side("2027-01-01", ["2027-01-01"]), side("2027-01-01", ["2027-01-01"]));
    expect(out).toEqual({ state: state({ length: 1, lastDay: "2027-01-01" }), ended: false, changed: true });
  });

  it("waits while one friend has reached the goal and the other's day is still running", () => {
    const out = settleFriendStreak(state(), side("2027-01-01", ["2027-01-01"]), side("2027-01-01"));
    expect(out).toEqual({ state: state(), ended: false, changed: false });
  });

  it("matches each friend's own calendar date when they live in different timezones", () => {
    // A is in Manila, already on 2 January; B is in Los Angeles, still on 1 January.
    const before = state({ length: 3, lastDay: "2026-12-31", startDay: "2026-12-29" });
    const a = side("2027-01-02", ["2027-01-01", "2027-01-02"]);
    const b = side("2027-01-01", ["2027-01-01"]);
    const out = settleFriendStreak(before, a, b);
    // 1 January counts (both reached it on their own 1 January); 2 January waits for B's day to begin and end.
    expect(out).toEqual({ state: { ...before, length: 4, lastDay: "2027-01-01" }, ended: false, changed: true });
  });

  it("does not end while the day a friend has not reached is still running for them", () => {
    // A (Manila) has moved on to 2 January having reached 1 January; B (Los Angeles) is still on 1 January.
    const before = state({ length: 2, lastDay: "2026-12-31", startDay: "2026-12-30" });
    const out = settleFriendStreak(before, side("2027-01-02", ["2027-01-01"]), side("2027-01-01"));
    expect(out.ended).toBe(false);
  });

  it("ends as soon as a friend's day is over without their goal, even if the other friend's day still runs", () => {
    // A (Manila) is on 2 January and never reached the goal on 1 January; B (Los Angeles) is still on 1 January.
    const before = state({ length: 5, lastDay: "2026-12-31", startDay: "2026-12-27" });
    const out = settleFriendStreak(before, side("2027-01-02"), side("2027-01-01", ["2027-01-01"]));
    expect(out).toEqual({ state: before, ended: true, changed: true });
  });

  it("ends when a whole day passes without both goals", () => {
    const before = state({ length: 1, lastDay: "2027-01-01" });
    const out = settleFriendStreak(before, side("2027-01-03", ["2027-01-02"]), side("2027-01-03", ["2027-01-03"]));
    expect(out.ended).toBe(true);
  });

  it("does not count a day a streak freeze covered: only goal days are passed in, so a frozen day is a missed day", () => {
    const before = state({ length: 4, lastDay: "2027-01-01" });
    // B's personal streak was bridged by a freeze on 2 January, but B did not reach the goal that day.
    const out = settleFriendStreak(before, side("2027-01-03", ["2027-01-02"]), side("2027-01-03"));
    expect(out.ended).toBe(true);
  });

  it("catches up several days at once", () => {
    const before = state({ length: 2, lastDay: "2026-12-28", startDay: "2026-12-27" });
    const days = ["2026-12-29", "2026-12-30", "2026-12-31"];
    const out = settleFriendStreak(before, side("2027-01-01", days), side("2027-01-01", days));
    expect(out.state).toEqual({ ...before, length: 5, lastDay: "2026-12-31" });
    expect(out.ended).toBe(false);
  });

  it("never ends a streak that has not started: the start moves to the first day both friends can still make", () => {
    // A is already on 4 January, so 1-3 January can no longer count, whatever B (still on the 3rd) does.
    const out = settleFriendStreak(state(), side("2027-01-04"), side("2027-01-03", ["2027-01-02"]));
    expect(out).toEqual({ state: state({ startDay: "2027-01-04" }), ended: false, changed: true });
  });

  it("is idempotent", () => {
    const a = side("2027-01-02", ["2027-01-01", "2027-01-02"]);
    const b = side("2027-01-02", ["2027-01-01"]);
    const once = settleFriendStreak(state(), a, b);
    expect(settleFriendStreak(once.state, a, b)).toEqual({ state: once.state, ended: false, changed: false });
  });

  it("waits, rather than ending, after a friend moves west to a date before the last counted day", () => {
    const before = state({ length: 3, lastDay: "2027-01-02", startDay: "2026-12-31" });
    const out = settleFriendStreak(before, side("2027-01-02"), side("2027-01-01"));
    expect(out).toEqual({ state: before, ended: false, changed: false });
  });
});

describe("friendStreakDay", () => {
  it("is the next day to count, with who has reached their goal on it", () => {
    const s = state({ length: 2, lastDay: "2027-01-01", startDay: "2026-12-31" });
    expect(friendStreakDay(s, side("2027-01-02", ["2027-01-02"]), side("2027-01-02"))).toEqual({
      day: "2027-01-02",
      aDone: true,
      bDone: false,
    });
    expect(friendStreakDay(state(), side("2027-01-01"), side("2027-01-01"))).toEqual({
      day: "2027-01-01",
      aDone: false,
      bDone: false,
    });
  });
});

describe("friendStreakSlotsFree", () => {
  it("counts active streaks and the invites a learner sent against the cap of five", () => {
    expect(MAX_FRIEND_STREAKS).toBe(5);
    expect(friendStreakSlotsFree({ active: 0, sentPending: 0 })).toBe(5);
    expect(friendStreakSlotsFree({ active: 3, sentPending: 2 })).toBe(0);
    expect(friendStreakSlotsFree({ active: 4, sentPending: 3 })).toBe(0);
  });
});

describe("friendStreakStatus", () => {
  // Manila (UTC+8) and Los Angeles (UTC-8): for 16 hours a day they are on different dates.
  const manila = (today: string, days: string[]) => side(today, days);
  const la = (today: string, days: string[]) => side(today, days);
  const status = (s: FriendStreakState, me: FriendSide, friend: FriendSide) => {
    const settled = settleFriendStreak(s, me, friend).state;
    const day = friendStreakDay(settled, me, friend);
    return friendStreakStatus(
      {
        length: settled.length,
        day: day.day,
        today: me.today,
        youDone: day.aDone,
        friendDone: day.bDone,
        youToday: me.goalDays.has(me.today),
      },
      "Ana",
    );
  };
  const before = state({ length: 3, lastDay: "2026-12-31", startDay: "2026-12-29" });

  it("tells a learner a day ahead that their own today still needs its goal", () => {
    // Manila is on 2 January and reached 1 January; Los Angeles is still on 1 January without it.
    const text = status(before, manila("2027-01-02", ["2027-01-01"]), la("2027-01-01", []));
    expect(text).toBe("Waiting for Ana to reach their goal on their 1 January. Reach your goal today too.");
  });

  it("says so when the learner a day ahead has already reached today's goal as well", () => {
    const text = status(before, manila("2027-01-02", ["2027-01-01", "2027-01-02"]), la("2027-01-01", []));
    expect(text).toBe("Waiting for Ana to reach their goal on their 1 January. You’ve reached today’s goal too.");
  });

  it("does not tell a learner a day behind that it is their turn when their today already counted", () => {
    // Los Angeles is on 1 January, already counted; Manila has reached 2 January too.
    const s = state({ length: 4, lastDay: "2027-01-01", startDay: "2026-12-29" });
    const text = status(s, la("2027-01-01", ["2027-01-01"]), manila("2027-01-02", ["2027-01-01", "2027-01-02"]));
    expect(text).toBe("Today counted. Reach your goal tomorrow to keep it going.");
  });

  it("describes the shared day when both friends are on it", () => {
    const s = state({ length: 2, lastDay: "2027-01-01", startDay: "2026-12-31" });
    expect(status(s, side("2027-01-02", ["2027-01-02"]), side("2027-01-02"))).toBe(
      "You’ve reached today’s goal. Waiting for Ana.",
    );
    expect(status(s, side("2027-01-02"), side("2027-01-02", ["2027-01-02"]))).toBe(
      "Ana has reached their goal. Your turn!",
    );
    expect(status(s, side("2027-01-02"), side("2027-01-02"))).toBe("Both reach your daily goal to keep it.");
    expect(status(state(), side("2027-01-01"), side("2027-01-01"))).toBe(
      "Both reach your daily goal on the same day to start it.",
    );
  });
});
