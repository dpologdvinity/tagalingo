/**
 * VAPID public key helpers for the browser (pure, no Node APIs: the reminder settings component imports them).
 * `pushManager.subscribe` wants the key as bytes; the server hands it over as URL-safe base64. A subscription made
 * with an older key (after the keys were rotated) can't receive pushes signed with the new one, so the component
 * compares keys before reusing a subscription.
 */

/** URL-safe base64 (padding optional) to bytes. */
export function applicationServerKey(base64url: string): Uint8Array<ArrayBuffer> {
  const base64 = base64url
    .replace(/-/g, "+")
    .replace(/_/g, "/")
    .padEnd(Math.ceil(base64url.length / 4) * 4, "=");
  const raw = atob(base64);
  const bytes = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
  return bytes;
}

/** Whether `existing` (a subscription's `options.applicationServerKey`) is the key `expected`. */
export function isSameKey(existing: ArrayBuffer | null, expected: Uint8Array): boolean {
  if (!existing || existing.byteLength !== expected.length) return false;
  const bytes = new Uint8Array(existing);
  return bytes.every((b, i) => b === expected[i]);
}
