/**
 * The VAPID keys that sign web pushes, from `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY` and `VAPID_SUBJECT` (pure; it
 * takes the environment as an argument so `lib/env.ts` and the plain-Node sender script share it).
 *
 * Reminders are optional: with none of the three set they are off and nothing is logged. A partial or malformed set
 * also turns them off, with a warning that names the variables and the rule, never a value. Generate a pair with
 * `npx web-push generate-vapid-keys`; the subject is a `mailto:` (or `https:`) contact push services can reach.
 */

export type VapidConfig = { publicKey: string; privateKey: string; subject: string };

const NAMES = ["VAPID_PUBLIC_KEY", "VAPID_PRIVATE_KEY", "VAPID_SUBJECT"] as const;

/** URL-safe base64 (no padding, as web-push writes it) that decodes to exactly `bytes` bytes. */
const isKey = (value: string, bytes: number) =>
  /^[A-Za-z0-9_-]+$/.test(value) && Buffer.from(value, "base64url").length === bytes;

export function vapidFromEnv(source: Record<string, string | undefined>): {
  config: VapidConfig | null;
  warnings: string[];
} {
  const value = (name: (typeof NAMES)[number]) => source[name]?.trim() || undefined;
  const missing = NAMES.filter((n) => !value(n));
  if (missing.length === NAMES.length) return { config: null, warnings: [] };
  const off = (problem: string) => ({ config: null, warnings: [`${problem}; reminders are off`] });
  if (missing.length) return off(`${missing.join(", ")}: missing`);

  const [publicKey, privateKey, subject] = NAMES.map((n) => value(n)!);
  // An uncompressed P-256 public key is 65 bytes and the private scalar 32 (what web-push checks too).
  if (!isKey(publicKey, 65)) return off("VAPID_PUBLIC_KEY: expected a URL-safe base64 P-256 public key");
  if (!isKey(privateKey, 32)) return off("VAPID_PRIVATE_KEY: expected a URL-safe base64 P-256 private key");
  if (!/^(mailto:\S+@\S+|https:\/\/\S+)$/.test(subject)) return off("VAPID_SUBJECT: expected a mailto: or https: URL");
  return { config: { publicKey, privateKey, subject }, warnings: [] };
}
