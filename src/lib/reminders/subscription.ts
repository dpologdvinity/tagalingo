/**
 * Checking a browser's push subscription before it is stored (pure).
 *
 * The sender POSTs to whatever `endpoint` a subscription names, so an unchecked endpoint would let any signed-in
 * learner make the server send requests to a host of their choosing (SSRF): an internal Fly address, the metadata
 * service, localhost. Only the push services browsers actually use are accepted, over https on the default port,
 * with no credentials in the URL. A host is matched exactly or, for services that shard across subdomains, as a
 * subdomain of a listed suffix.
 */
import { z } from "zod";

/** Push services, by host. `exact` hosts must match fully; a `suffix` matches any subdomain of it. */
export const PUSH_SERVICES: readonly { host: string; match: "exact" | "suffix"; browsers: string }[] = [
  { host: "fcm.googleapis.com", match: "exact", browsers: "Chrome, Opera, Samsung Internet, Brave" },
  { host: "android.googleapis.com", match: "exact", browsers: "older Chrome (GCM)" },
  { host: "updates.push.services.mozilla.com", match: "exact", browsers: "Firefox" },
  { host: "push.apple.com", match: "suffix", browsers: "Safari (web.push.apple.com)" },
  { host: "notify.windows.com", match: "suffix", browsers: "Edge (wns2-*.notify.windows.com)" },
];

/** Real endpoints are a few hundred characters; this leaves room without storing arbitrary blobs. */
const MAX_ENDPOINT_LENGTH = 2048;

export function isAllowedPushEndpoint(value: string): boolean {
  if (value.length > MAX_ENDPOINT_LENGTH) return false;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return false;
  }
  if (url.protocol !== "https:" || url.port !== "" || url.username !== "" || url.password !== "") return false;
  const host = url.hostname; // lowercased by URL; IP literals and trailing dots never match a listed host
  return PUSH_SERVICES.some((s) => host === s.host || (s.match === "suffix" && host.endsWith(`.${s.host}`)));
}

/** A base64url (or padded base64) string that decodes to exactly `bytes` bytes. */
const keyOf = (bytes: number) =>
  z
    .string()
    .max(128)
    .regex(/^[A-Za-z0-9_-]+={0,2}$/)
    .refine((s) => Buffer.from(s.replace(/=+$/, ""), "base64url").length === bytes);

const schema = z.object({
  endpoint: z.string().refine(isAllowedPushEndpoint),
  // An uncompressed P-256 public key and the 16-byte auth secret (RFC 8291).
  keys: z.object({ p256dh: keyOf(65), auth: keyOf(16) }),
});

export type StoredSubscription = { endpoint: string; p256dh: string; auth: string };

/** Validate `PushSubscription.toJSON()` from the browser. Says only whether it passed: nothing to show a learner. */
export function parseSubscription(input: unknown): { ok: true; subscription: StoredSubscription } | { ok: false } {
  const parsed = schema.safeParse(input);
  if (!parsed.success) return { ok: false };
  const { endpoint, keys } = parsed.data;
  return { ok: true, subscription: { endpoint, p256dh: keys.p256dh, auth: keys.auth } };
}

/**
 * The host of the endpoint in a refused subscription, or null. Only the host is ever logged: the path is a
 * per-browser token. A browser using a push service missing from `PUSH_SERVICES` then shows up in the logs.
 */
export function endpointHost(input: unknown): string | null {
  const endpoint = typeof input === "object" && input !== null ? (input as { endpoint?: unknown }).endpoint : null;
  if (typeof endpoint !== "string") return null;
  try {
    return new URL(endpoint).host;
  } catch {
    return null;
  }
}
