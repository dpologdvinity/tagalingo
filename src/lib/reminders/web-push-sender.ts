/**
 * The real push sender: encrypts a reminder for one subscription and POSTs it to the browser's push service with
 * `web-push`, signed with the app's VAPID keys. Only the sender script uses it; app code never sends pushes.
 *
 * The endpoint is checked again here, so a row stored before a rule change can't make the server POST anywhere
 * but a known push service; one that fails is reported as gone, which deletes it.
 */
import { sendNotification, WebPushError } from "web-push";
import type { VapidConfig } from "./config";
import type { PushSender } from "./run";
import { isAllowedPushEndpoint } from "./subscription";

/** A reminder is stale by bedtime: push services drop it if the device stays offline this long. */
const TTL_SECONDS = 4 * 3600;

/** How long to wait on one push service before counting the push as failed. */
const TIMEOUT_MS = 10_000;

export function webPushSender(vapid: VapidConfig): PushSender {
  return async (target, payload) => {
    if (!isAllowedPushEndpoint(target.endpoint)) return { ok: false, gone: true };
    try {
      await sendNotification(
        { endpoint: target.endpoint, keys: { p256dh: target.p256dh, auth: target.auth } },
        JSON.stringify(payload),
        {
          vapidDetails: { subject: vapid.subject, publicKey: vapid.publicKey, privateKey: vapid.privateKey },
          TTL: TTL_SECONDS,
          // A newer reminder replaces one the push service is still holding for an offline device.
          topic: "daily-reminder",
          timeout: TIMEOUT_MS,
        },
      );
      return { ok: true };
    } catch (error) {
      if (error instanceof WebPushError) {
        return { ok: false, gone: error.statusCode === 404 || error.statusCode === 410, status: error.statusCode };
      }
      return { ok: false, gone: false };
    }
  };
}
