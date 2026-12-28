import { describe, expect, it } from "vitest";
import { endpointHost, isAllowedPushEndpoint, parseSubscription } from "./subscription";

// Real-shaped keys: a 65-byte P-256 point and a 16-byte auth secret, base64url without padding.
const p256dh = Buffer.concat([Buffer.from([4]), Buffer.alloc(64, 7)]).toString("base64url");
const auth = Buffer.alloc(16, 3).toString("base64url");
const sub = (endpoint: string, keys: Record<string, unknown> = { p256dh, auth }) => ({
  endpoint,
  expirationTime: null,
  keys,
});

describe("isAllowedPushEndpoint", () => {
  it("accepts the browsers' push services", () => {
    for (const url of [
      "https://fcm.googleapis.com/fcm/send/abc:def",
      "https://fcm.googleapis.com/wp/abc",
      "https://updates.push.services.mozilla.com/wpush/v2/gAAAA",
      "https://web.push.apple.com/QGx",
      "https://wns2-par02p.notify.windows.com/w/?token=BQYAAA",
      "https://FCM.googleapis.com:443/fcm/send/x",
    ]) {
      expect(isAllowedPushEndpoint(url), url).toBe(true);
    }
  });

  it("refuses anything that could point the sender at another host", () => {
    for (const url of [
      "http://fcm.googleapis.com/fcm/send/x", // not https
      "https://fcm.googleapis.com:8443/fcm/send/x", // odd port
      "https://user:pw@fcm.googleapis.com/fcm/send/x", // credentials
      "https://fcm.googleapis.com.evil.example/x", // lookalike suffix
      "https://evilnotify.windows.com/w/", // not a subdomain
      "https://notify.windows.com.example/w/",
      "https://localhost/push",
      "https://127.0.0.1/push",
      "https://[::1]/push",
      "https://169.254.169.254/latest/meta-data",
      "https://tagalingo.internal/push",
      "https://[fdaa::3]/push",
      "https://fcm.googleapis.com./fcm/send/x", // trailing dot
      "not a url",
      "",
      `https://fcm.googleapis.com/fcm/send/${"x".repeat(2100)}`, // too long to be real
    ]) {
      expect(isAllowedPushEndpoint(url), url).toBe(false);
    }
  });
});

describe("parseSubscription", () => {
  it("keeps the endpoint and keys of a browser subscription", () => {
    expect(parseSubscription(sub("https://fcm.googleapis.com/fcm/send/abc"))).toEqual({
      ok: true,
      subscription: { endpoint: "https://fcm.googleapis.com/fcm/send/abc", p256dh, auth },
    });
  });

  it("accepts padded base64", () => {
    const padded = sub("https://fcm.googleapis.com/fcm/send/abc", { p256dh: `${p256dh}=`, auth: `${auth}==` });
    expect(parseSubscription(padded).ok).toBe(true);
  });

  it("refuses a disallowed endpoint", () => {
    expect(parseSubscription(sub("https://127.0.0.1/push"))).toEqual({ ok: false });
  });

  it("refuses keys of the wrong size or alphabet", () => {
    for (const keys of [
      { p256dh: auth, auth },
      { p256dh, auth: p256dh },
      { p256dh: "not base64!", auth },
      { p256dh },
      {},
    ]) {
      expect(parseSubscription(sub("https://fcm.googleapis.com/fcm/send/abc", keys)).ok).toBe(false);
    }
  });

  it("refuses non-objects", () => {
    for (const value of [null, undefined, "https://fcm.googleapis.com/x", 42, []]) {
      expect(parseSubscription(value).ok).toBe(false);
    }
  });
});

describe("endpointHost", () => {
  it("gives only the host of a refused endpoint, for a log line that names the missing push service", () => {
    expect(endpointHost({ endpoint: "https://jmt17.google.com/fcm/send/SECRET-TOKEN" })).toBe("jmt17.google.com");
    expect(endpointHost({ endpoint: "not a url" })).toBeNull();
    expect(endpointHost({ endpoint: 42 })).toBeNull();
    expect(endpointHost(null)).toBeNull();
  });
});
