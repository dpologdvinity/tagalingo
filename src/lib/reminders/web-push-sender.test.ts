import { beforeEach, describe, expect, it, vi } from "vitest";

const sendNotification = vi.fn();
vi.mock("web-push", () => {
  class WebPushError extends Error {
    constructor(
      message: string,
      readonly statusCode: number,
    ) {
      super(message);
    }
  }
  return { sendNotification, WebPushError };
});

const { WebPushError } = await import("web-push");
const { webPushSender } = await import("./web-push-sender");

const vapid = { publicKey: "pub", privateKey: "priv", subject: "mailto:hello@example.org" };
const target = { endpoint: "https://fcm.googleapis.com/fcm/send/abc", p256dh: "p", auth: "a" };
const payload = {
  kind: "start" as const,
  title: "Tara, mag-aral tayo!",
  body: "Let’s study! A short lesson starts a new streak.",
  url: "/learn" as const,
  tag: "daily-reminder" as const,
};
const send = webPushSender(vapid);

beforeEach(() => sendNotification.mockReset());

describe("webPushSender", () => {
  it("sends the payload as JSON, signed with the VAPID keys, short-lived and collapsible", async () => {
    sendNotification.mockResolvedValue({ statusCode: 201 });
    expect(await send(target, payload, 2 * 3600)).toEqual({ ok: true });
    const [subscription, body, options] = sendNotification.mock.calls[0];
    expect(subscription).toEqual({ endpoint: target.endpoint, keys: { p256dh: "p", auth: "a" } });
    expect(JSON.parse(body)).toEqual(payload);
    expect(options).toMatchObject({
      vapidDetails: { subject: vapid.subject, publicKey: "pub", privateKey: "priv" },
      topic: "daily-reminder",
    });
    // The TTL the run worked out (never past the learner's midnight) is the one the push service gets.
    expect(options.TTL).toBe(2 * 3600);
    expect(options.timeout).toBeGreaterThan(0);
  });

  it("reports 404 and 410 as gone and other statuses as failures", async () => {
    for (const [status, gone] of [
      [404, true],
      [410, true],
      [429, false],
      [500, false],
    ] as const) {
      sendNotification.mockRejectedValueOnce(new WebPushError("push service said no", status, {}, "", target.endpoint));
      expect(await send(target, payload, 3600)).toEqual({ ok: false, gone, status });
    }
  });

  it("reports network errors as plain failures", async () => {
    sendNotification.mockRejectedValueOnce(new Error("socket hang up"));
    expect(await send(target, payload, 3600)).toEqual({ ok: false, gone: false });
  });

  it("never posts to an endpoint outside the push services, even one already stored", async () => {
    expect(await send({ ...target, endpoint: "https://169.254.169.254/latest" }, payload, 3600)).toEqual({
      ok: false,
      gone: true,
    });
    expect(sendNotification).not.toHaveBeenCalled();
  });
});
