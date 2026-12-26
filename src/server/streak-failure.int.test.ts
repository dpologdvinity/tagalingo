/**
 * Read paths survive a settlement failure: when taking the learner lock throws (lock wait, timeout,
 * deadlock), `settleStreakFreezesOrKeep` logs it and returns the unsettled user.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { db } from "@/lib/db";

vi.mock("./lock", () => ({
  lockLearner: vi.fn(async () => {
    throw new Error("lock wait timeout");
  }),
}));

const { settleStreakFreezesOrKeep } = await import("./streak");

afterEach(() => vi.restoreAllMocks());

describe("settleStreakFreezesOrKeep", () => {
  it("logs a settlement failure and returns the unsettled user", async () => {
    const user = await db.user.create({
      data: {
        email: `streakfail${Date.now()}@test.local`,
        name: "Failing Settle",
        passwordHash: "x",
        timezone: "UTC",
        currentStreak: 10,
        lastStreakDay: "2026-12-07",
        streakFreezes: 1,
      },
    });
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const result = await settleStreakFreezesOrKeep(user, new Date(Date.UTC(2026, 11, 9, 12)));
    expect(result).toBe(user);
    expect(log).toHaveBeenCalledOnce();
    expect(await db.streakFreezeUse.count({ where: { userId: user.id } })).toBe(0);
  });
});
