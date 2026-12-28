/** Unit tests for the reminder actions' guards: signed out, reminders not configured, and the shared demo account. */
import { beforeEach, describe, expect, it, vi } from "vitest";

const getCurrentUser = vi.hoisted(() => vi.fn());
const getEnv = vi.hoisted(() => vi.fn());
const server = vi.hoisted(() => ({
  subscribeToReminders: vi.fn(),
  unsubscribeFromReminders: vi.fn(),
  setReminderTime: vi.fn(),
}));
vi.mock("@/server/session", () => ({ getCurrentUser }));
vi.mock("@/lib/env", () => ({ getEnv }));
vi.mock("@/server/reminders", () => server);

import { DEMO_ACCOUNT } from "@/lib/demo";
import { setReminderTimeAction, turnOffRemindersAction, turnOnRemindersAction } from "./reminders";

const VAPID = { publicKey: "p", privateKey: "k", subject: "mailto:a@b.c" };
const calls = [
  () => turnOnRemindersAction({ endpoint: "x" }, "19:00"),
  () => turnOffRemindersAction(),
  () => setReminderTimeAction("19:00"),
];

beforeEach(() => {
  vi.resetAllMocks();
  getEnv.mockReturnValue({ VAPID });
  for (const fn of Object.values(server)) fn.mockResolvedValue({ ok: true });
});

describe("reminder actions", () => {
  it("pass a signed-in learner's request on", async () => {
    getCurrentUser.mockResolvedValue({ id: "u1", email: "me@example.org" });
    for (const call of calls) expect(await call()).toEqual({ ok: true });
    expect(server.subscribeToReminders).toHaveBeenCalledWith("u1", { endpoint: "x" }, "19:00");
    expect(server.unsubscribeFromReminders).toHaveBeenCalledWith("u1");
    expect(server.setReminderTime).toHaveBeenCalledWith("u1", "19:00");
  });

  it("refuse a signed-out caller", async () => {
    getCurrentUser.mockResolvedValue(null);
    for (const call of calls) expect(await call()).toEqual({ ok: false, error: expect.stringMatching(/session/) });
    expect(Object.values(server).every((fn) => fn.mock.calls.length === 0)).toBe(true);
  });

  it("refuse when reminders aren't configured", async () => {
    getCurrentUser.mockResolvedValue({ id: "u1", email: "me@example.org" });
    getEnv.mockReturnValue({ VAPID: null });
    for (const call of calls) expect((await call()).ok).toBe(false);
    expect(Object.values(server).every((fn) => fn.mock.calls.length === 0)).toBe(true);
  });

  it("refuse the shared demo account, whose reminders would reach everyone who tried the demo", async () => {
    getCurrentUser.mockResolvedValue({ id: "demo", email: DEMO_ACCOUNT.email });
    for (const call of calls) expect(await call()).toEqual({ ok: false, error: expect.stringMatching(/demo/) });
    expect(Object.values(server).every((fn) => fn.mock.calls.length === 0)).toBe(true);
  });
});
