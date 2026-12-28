/**
 * A stand-in for the browser's notification and push APIs, for the reminder specs. Playwright's headless Chromium
 * reports notifications as denied whatever the context grants, and has no push service to subscribe to, so the page
 * gets these instead: `Notification.permission` and `requestPermission()` answer `permission`, and
 * `PushManager.subscribe()` returns a subscription shaped like Chrome's (an FCM endpoint with real-sized keys).
 * Everything after the browser hands the subscription over (server action, validation, storage, sender) is real.
 */
import type { Page } from "@playwright/test";

export type StubbedPermission = "default" | "granted" | "denied";

export async function stubPushApi(page: Page, { permission = "default" }: { permission?: StubbedPermission } = {}) {
  await page.addInitScript((initial: StubbedPermission) => {
    // Kept in localStorage, like the browser keeps them, so a reload still sees the permission and subscription.
    const store = {
      get permission(): StubbedPermission {
        return (localStorage.getItem("e2e-push-permission") as StubbedPermission | null) ?? initial;
      },
      set permission(value: StubbedPermission) {
        localStorage.setItem("e2e-push-permission", value);
      },
    };
    Object.defineProperty(Notification, "permission", { configurable: true, get: () => store.permission });
    Notification.requestPermission = async () => {
      // A real prompt the learner answers "Allow" to; an earlier "Block" sticks.
      if (store.permission === "default") store.permission = "granted";
      return store.permission;
    };
    const b64url = (bytes: Uint8Array) =>
      btoa(String.fromCharCode(...bytes))
        .replace(/\+/g, "-")
        .replace(/\//g, "_")
        .replace(/=+$/, "");
    const random = (n: number) => crypto.getRandomValues(new Uint8Array(n));
    type Saved = { endpoint: string; expirationTime: null; keys: { p256dh: string; auth: string }; key: number[] };
    const toSubscription = (saved: Saved) =>
      ({
        endpoint: saved.endpoint,
        expirationTime: null,
        options: { userVisibleOnly: true, applicationServerKey: new Uint8Array(saved.key).buffer },
        toJSON: () => ({ endpoint: saved.endpoint, expirationTime: null, keys: saved.keys }),
        unsubscribe: async () => {
          localStorage.removeItem("e2e-push-subscription");
          return true;
        },
      }) as unknown as PushSubscription;
    PushManager.prototype.subscribe = async function (options?: PushSubscriptionOptionsInit) {
      const p256dh = random(65);
      p256dh[0] = 4; // an uncompressed P-256 point
      const key = options?.applicationServerKey;
      const saved: Saved = {
        endpoint: `https://fcm.googleapis.com/fcm/send/e2e-${b64url(random(12))}`,
        expirationTime: null,
        keys: { p256dh: b64url(p256dh), auth: b64url(random(16)) },
        key: key instanceof Uint8Array ? Array.from(key as Uint8Array) : [],
      };
      localStorage.setItem("e2e-push-subscription", JSON.stringify(saved));
      return toSubscription(saved);
    };
    PushManager.prototype.getSubscription = async () => {
      const saved = localStorage.getItem("e2e-push-subscription");
      return saved ? toSubscription(JSON.parse(saved) as Saved) : null;
    };
  }, permission);
}
