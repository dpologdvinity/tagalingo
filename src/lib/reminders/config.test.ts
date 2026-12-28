import { describe, expect, it } from "vitest";
import { vapidFromEnv } from "./config";

// Shaped like `web-push generate-vapid-keys`: a 65-byte public point and a 32-byte private scalar, base64url.
const publicKey = Buffer.concat([Buffer.from([4]), Buffer.alloc(64, 1)]).toString("base64url");
const privateKey = Buffer.alloc(32, 2).toString("base64url");
const full = { VAPID_PUBLIC_KEY: publicKey, VAPID_PRIVATE_KEY: privateKey, VAPID_SUBJECT: "mailto:hello@example.org" };

describe("vapidFromEnv", () => {
  it("is off, quietly, when nothing is set", () => {
    expect(vapidFromEnv({})).toEqual({ config: null, warnings: [] });
  });

  it("reads all three variables", () => {
    expect(vapidFromEnv(full)).toEqual({
      config: { publicKey, privateKey, subject: "mailto:hello@example.org" },
      warnings: [],
    });
    // The documented production value: the site itself, so no personal address goes to the push services.
    expect(vapidFromEnv({ ...full, VAPID_SUBJECT: "https://tagalingo.fly.dev" }).config?.subject).toBe(
      "https://tagalingo.fly.dev",
    );
  });

  it("turns reminders off with a warning when only some are set", () => {
    const { config, warnings } = vapidFromEnv({ VAPID_PUBLIC_KEY: publicKey });
    expect(config).toBeNull();
    expect(warnings).toEqual(["VAPID_PRIVATE_KEY, VAPID_SUBJECT: missing; reminders are off"]);
  });

  it("names a malformed variable without echoing its value", () => {
    for (const [name, value] of [
      ["VAPID_SUBJECT", "hello@example.org"],
      ["VAPID_SUBJECT", "http://example.org"],
      ["VAPID_PUBLIC_KEY", privateKey],
      ["VAPID_PRIVATE_KEY", "not base64!"],
    ] as const) {
      const { config, warnings } = vapidFromEnv({ ...full, [name]: value });
      expect(config).toBeNull();
      expect(warnings).toHaveLength(1);
      expect(warnings[0].startsWith(`${name}: `)).toBe(true);
      expect(warnings[0].endsWith("; reminders are off")).toBe(true);
      expect(warnings[0]).not.toContain(value);
    }
  });
});
