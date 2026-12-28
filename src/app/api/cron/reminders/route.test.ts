/** Unit tests for POST /api/cron/reminders: closed without a secret, bearer auth, the run limit, and the send. */
import { beforeEach, describe, expect, it, vi } from "vitest";

const getEnv = vi.hoisted(() => vi.fn());
const consume = vi.hoisted(() => vi.fn());
const sendDueReminders = vi.hoisted(() => vi.fn());
const webPushSender = vi.hoisted(() => vi.fn());
vi.mock("@/lib/env", () => ({ getEnv }));
vi.mock("@/lib/db", () => ({ db: { fake: "db" } }));
vi.mock("@/server/rate-limit-db", () => ({ consume }));
vi.mock("@/lib/reminders/run", () => ({ sendDueReminders }));
vi.mock("@/lib/reminders/web-push-sender", () => ({ webPushSender }));

import { RATE_LIMITS, cronRemindersKey } from "@/lib/rate-limit";
import { POST } from "./route";

const SECRET = "c".repeat(44);
const VAPID = { publicKey: "p", privateKey: "k", subject: "https://tagalingo.fly.dev" };
const SUMMARY = { reminded: 2, pushes: 3, delivered: 3, removed: 0, failed: 0 };
const call = (authorization?: string) =>
  POST(
    new Request("http://localhost/api/cron/reminders", {
      method: "POST",
      headers: authorization ? { authorization } : {},
    }),
  );

beforeEach(() => {
  vi.resetAllMocks();
  getEnv.mockReturnValue({ CRON_SECRET: SECRET, VAPID });
  consume.mockResolvedValue({ allowed: true, retryAfterSeconds: 0 });
  sendDueReminders.mockResolvedValue(SUMMARY);
  webPushSender.mockReturnValue("real-sender");
});

describe("POST /api/cron/reminders", () => {
  it("runs the sender with the real push service and returns the counts", async () => {
    const res = await call(`Bearer ${SECRET}`);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual(SUMMARY);
    expect(res.headers.get("cache-control")).toContain("no-store");
    expect(webPushSender).toHaveBeenCalledWith(VAPID);
    expect(sendDueReminders).toHaveBeenCalledWith({ fake: "db" }, "real-sender");
    expect(consume).toHaveBeenCalledWith(cronRemindersKey, RATE_LIMITS.cronReminders);
  });

  it("doesn't exist without CRON_SECRET", async () => {
    getEnv.mockReturnValue({ CRON_SECRET: undefined, VAPID });
    expect((await call(`Bearer ${SECRET}`)).status).toBe(404);
    expect(sendDueReminders).not.toHaveBeenCalled();
  });

  it("answers 401 to a missing or wrong token, before touching the database", async () => {
    for (const header of [undefined, `Bearer ${SECRET}x`, SECRET]) {
      expect((await call(header)).status).toBe(401);
    }
    expect(consume).not.toHaveBeenCalled();
    expect(sendDueReminders).not.toHaveBeenCalled();
  });

  it("answers 503 when reminders are off, so the scheduler's run shows the misconfiguration", async () => {
    getEnv.mockReturnValue({ CRON_SECRET: SECRET, VAPID: null });
    expect((await call(`Bearer ${SECRET}`)).status).toBe(503);
    expect(sendDueReminders).not.toHaveBeenCalled();
  });

  it("limits authorised runs, saying when to retry", async () => {
    consume.mockResolvedValue({ allowed: false, retryAfterSeconds: 120 });
    const res = await call(`Bearer ${SECRET}`);
    expect(res.status).toBe(429);
    expect(res.headers.get("retry-after")).toBe("120");
    expect(sendDueReminders).not.toHaveBeenCalled();
  });

  it("answers 500 without details when the run fails", async () => {
    sendDueReminders.mockRejectedValue(new Error("db down: postgres://secret"));
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const res = await call(`Bearer ${SECRET}`);
    expect(res.status).toBe(500);
    expect(await res.text()).not.toContain("secret");
  });
});
