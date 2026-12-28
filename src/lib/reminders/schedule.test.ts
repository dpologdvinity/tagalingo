import { describe, expect, it } from "vitest";
import {
  DEFAULT_REMINDER_MINUTES,
  LATEST_REMINDER_MINUTES,
  MAX_PUSH_TTL_SECONDS,
  MIN_PUSH_TTL_SECONDS,
  reminderTtlSeconds,
  formatReminderTime,
  localMinutes,
  parseReminderTime,
  reminderDecision,
  type ReminderCheck,
} from "./schedule";

const base: ReminderCheck = {
  now: new Date("2026-12-28T11:00:00Z"), // 19:00 in Manila (UTC+8, no DST)
  timeZone: "Asia/Manila",
  reminderMinutes: DEFAULT_REMINDER_MINUTES,
  lastReminderAt: null,
  todayXp: 0,
  dailyGoalXp: 20,
};
const at = (iso: string) => new Date(iso);

describe("reminder times", () => {
  it("defaults to 19:00", () => {
    expect(DEFAULT_REMINDER_MINUTES).toBe(19 * 60);
    expect(formatReminderTime(DEFAULT_REMINDER_MINUTES)).toBe("19:00");
  });

  it("round-trips HH:MM", () => {
    expect(parseReminderTime("07:05")).toBe(7 * 60 + 5);
    expect(formatReminderTime(7 * 60 + 5)).toBe("07:05");
    expect(parseReminderTime("00:00")).toBe(0);
    expect(parseReminderTime("23:00")).toBe(23 * 60);
  });

  it("stops at 23:00, so the scheduler always has a run left before midnight", () => {
    expect(LATEST_REMINDER_MINUTES).toBe(23 * 60);
    for (const late of ["23:01", "23:30", "23:59"]) expect(parseReminderTime(late)).toBeNull();
  });

  it("refuses anything that is not a time of day", () => {
    for (const bad of ["24:00", "7:5", "19:60", "", "19:00:00", "-1:00", "ab:cd", " 19:00"]) {
      expect(parseReminderTime(bad)).toBeNull();
    }
  });

  it("reads the local wall clock, falling back to UTC for an unknown zone", () => {
    expect(localMinutes(at("2026-12-28T11:00:00Z"), "Asia/Manila")).toBe(19 * 60);
    expect(localMinutes(at("2026-12-28T11:00:00Z"), "America/Los_Angeles")).toBe(3 * 60);
    expect(localMinutes(at("2026-12-28T11:30:00Z"), "Not/AZone")).toBe(11 * 60 + 30);
    // Midnight is 0, not 24 (some engines print "24" for h24 clocks).
    expect(localMinutes(at("2026-12-28T16:00:00Z"), "Asia/Manila")).toBe(0);
  });
});

describe("reminderDecision", () => {
  it("waits until the chosen time, then sends", () => {
    expect(reminderDecision({ ...base, now: at("2026-12-28T10:59:00Z") })).toEqual({
      send: false,
      reason: "too-early",
    });
    expect(reminderDecision(base)).toEqual({ send: true, today: "2026-12-28" });
    expect(reminderDecision({ ...base, now: at("2026-12-28T15:45:00Z") })).toEqual({ send: true, today: "2026-12-28" });
  });

  it("stays quiet once the daily goal is met, even after the chosen time", () => {
    expect(reminderDecision({ ...base, todayXp: 20 })).toEqual({ send: false, reason: "goal-met" });
    expect(reminderDecision({ ...base, todayXp: 35 })).toEqual({ send: false, reason: "goal-met" });
    expect(reminderDecision({ ...base, todayXp: 19 }).send).toBe(true);
  });

  it("sends at most once per local day", () => {
    expect(
      reminderDecision({ ...base, now: at("2026-12-28T15:00:00Z"), lastReminderAt: at("2026-12-28T11:00:00Z") }),
    ).toEqual({ send: false, reason: "sent-today" });
    // Yesterday's 19:00 reminder does not block today's.
    expect(reminderDecision({ ...base, lastReminderAt: at("2026-12-27T11:05:00Z") }).send).toBe(true);
  });

  it("uses the learner's day, not the UTC day", () => {
    // Manila: last sent 23:30 on the 28th (15:30Z); now 19:00 on the 29th.
    expect(
      reminderDecision({ ...base, now: at("2026-12-29T11:00:00Z"), lastReminderAt: at("2026-12-28T15:30:00Z") }).send,
    ).toBe(true);
    // Los Angeles: 19:00 local is 03:00Z the next UTC day; the 28th's reminder (29th 03:00Z) and the 29th's
    // (30th 03:00Z) fall on different local days.
    const la = { ...base, timeZone: "America/Los_Angeles" };
    expect(
      reminderDecision({ ...la, now: at("2026-12-30T03:00:00Z"), lastReminderAt: at("2026-12-29T03:00:00Z") }),
    ).toEqual({ send: true, today: "2026-12-29" });
    // 19:30 on the 29th in Los Angeles is 03:30Z on the 30th: already sent today there.
    expect(
      reminderDecision({ ...la, now: at("2026-12-30T03:30:00Z"), lastReminderAt: at("2026-12-30T03:00:00Z") }),
    ).toEqual({ send: false, reason: "sent-today" });
  });

  it("handles a chosen time the spring-forward gap skips", () => {
    // New York, 2027-03-14: 02:00 jumps to 03:00, so 02:30 never happens. 01:59 EST is 06:59Z; 03:00 EDT is 07:00Z.
    const ny = { ...base, timeZone: "America/New_York", reminderMinutes: 2 * 60 + 30 };
    expect(reminderDecision({ ...ny, now: at("2027-03-14T06:59:00Z") }).send).toBe(false);
    expect(reminderDecision({ ...ny, now: at("2027-03-14T07:00:00Z") })).toEqual({ send: true, today: "2027-03-14" });
  });

  it("sends once when fall-back repeats the chosen time", () => {
    // New York, 2027-11-07: 01:30 happens at 05:30Z (EDT) and again at 06:30Z (EST).
    const ny = { ...base, timeZone: "America/New_York", reminderMinutes: 90 };
    expect(reminderDecision({ ...ny, now: at("2027-11-07T05:30:00Z") }).send).toBe(true);
    expect(
      reminderDecision({ ...ny, now: at("2027-11-07T06:30:00Z"), lastReminderAt: at("2027-11-07T05:30:00Z") }),
    ).toEqual({ send: false, reason: "sent-today" });
  });

  it("never sends two within 12 hours, even when a timezone change starts a new local day", () => {
    // Sent at 19:00 in Manila (11:00Z), which is 23:00 in UTC+12. The learner switches to UTC+12 with a
    // midnight reminder: at 13:00Z it is 01:00 on the next local day there, but only 2 hours later.
    const moved = { ...base, timeZone: "Etc/GMT-12", reminderMinutes: 0 };
    const sentAt = at("2026-12-28T11:00:00Z");
    expect(reminderDecision({ ...moved, now: at("2026-12-28T13:00:00Z"), lastReminderAt: sentAt })).toEqual({
      send: false,
      reason: "too-soon",
    });
    expect(reminderDecision({ ...moved, now: at("2026-12-28T23:00:00Z"), lastReminderAt: sentAt }).send).toBe(true);
  });

  it("sends exactly once when the scheduler runs every 15 minutes all day", () => {
    let lastReminderAt: Date | null = null;
    let sent = 0;
    for (let t = Date.parse("2026-12-27T16:00:00Z"); t < Date.parse("2026-12-28T16:00:00Z"); t += 15 * 60_000) {
      const decision = reminderDecision({ ...base, now: new Date(t), lastReminderAt });
      if (decision.send) {
        sent++;
        lastReminderAt = new Date(t);
      }
    }
    expect(sent).toBe(1);
    expect(lastReminderAt).toEqual(at("2026-12-28T11:00:00Z"));
  });

  it("skips the day when too little of it is left for the push to arrive before midnight", () => {
    // Manila 23:52 is 15:52Z: 8 minutes to local midnight.
    expect(reminderDecision({ ...base, now: at("2026-12-28T15:52:00Z") })).toEqual({ send: false, reason: "too-late" });
    // 23:45 still leaves 15 minutes.
    expect(reminderDecision({ ...base, now: at("2026-12-28T15:45:00Z") }).send).toBe(true);
  });
});

describe("reminderTtlSeconds", () => {
  it("is at most 4 hours", () => {
    expect(MAX_PUSH_TTL_SECONDS).toBe(4 * 3600);
    // Manila 08:00: 16 hours to midnight.
    expect(reminderTtlSeconds(at("2026-12-28T00:00:00Z"), "Asia/Manila")).toBe(MAX_PUSH_TTL_SECONDS);
  });

  it("ends at local midnight, so a late delivery never arrives on the next day", () => {
    // Manila 22:00 (14:00Z): 2 hours left.
    expect(reminderTtlSeconds(at("2026-12-28T14:00:00Z"), "Asia/Manila")).toBe(2 * 3600);
    // Los Angeles 21:30 (05:30Z next UTC day).
    expect(reminderTtlSeconds(at("2026-12-29T05:30:00Z"), "America/Los_Angeles")).toBe(2.5 * 3600);
  });

  it("measures a DST night by the real clock", () => {
    // New York 2027-11-07 is 25 hours long. 22:00 EST (03:00Z on the 8th) is 2 hours from midnight.
    expect(reminderTtlSeconds(at("2027-11-08T03:00:00Z"), "America/New_York")).toBe(2 * 3600);
    // Spring forward 2027-03-14: 22:00 EDT (02:00Z on the 15th) is 2 hours from midnight.
    expect(reminderTtlSeconds(at("2027-03-15T02:00:00Z"), "America/New_York")).toBe(2 * 3600);
  });

  it(`is under ${MIN_PUSH_TTL_SECONDS / 60} minutes in the last minutes of the day`, () => {
    expect(reminderTtlSeconds(at("2026-12-28T15:55:00Z"), "Asia/Manila")).toBeLessThan(MIN_PUSH_TTL_SECONDS);
  });
});
