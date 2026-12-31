/**
 * Pure rules for the one-time links in account emails: password reset, email verification and email change.
 *
 * A link token is `<selector>.<verifier>`, both URL-safe base64. The selector (16 random bytes) is the row id
 * and is safe to look up by; the verifier (32 random bytes) is the secret. The database keeps only the SHA-256
 * of the verifier, so a leaked table can't be turned into working links, and the server compares hashes with
 * `timingSafeEqual`, so response time says nothing about how much of a guess was right. Storage and single use
 * live in `server/account-tokens.ts`.
 */
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";

/** What a token lets its holder do. Mirrors the `AccountTokenKind` enum in `prisma/schema.prisma`. */
export type TokenKind = "PASSWORD_RESET" | "EMAIL_VERIFY" | "EMAIL_CHANGE";

const HOUR_MS = 60 * 60 * 1000;

/** How long each kind of link works: a reset link is the most dangerous, so it is the shortest. */
export const TOKEN_TTL_MS: Record<TokenKind, number> = {
  PASSWORD_RESET: HOUR_MS,
  EMAIL_VERIFY: 24 * HOUR_MS,
  EMAIL_CHANGE: 24 * HOUR_MS,
};

const SELECTOR_BYTES = 16;
const VERIFIER_BYTES = 32;
/** Unpadded base64url lengths of the two parts (ceil(bytes * 4 / 3)). */
const TOKEN_PATTERN = /^([A-Za-z0-9_-]{22})\.([A-Za-z0-9_-]{43})$/;

/** SHA-256 of the verifier, hex. This, never the verifier, is what gets stored. */
export function hashVerifier(verifier: string): string {
  return createHash("sha256").update(verifier).digest("hex");
}

/** A fresh link token, the row id to store it under and the hash to store with it. */
export function createToken(): { token: string; selector: string; verifierHash: string } {
  const selector = randomBytes(SELECTOR_BYTES).toString("base64url");
  const verifier = randomBytes(VERIFIER_BYTES).toString("base64url");
  return { token: `${selector}.${verifier}`, selector, verifierHash: hashVerifier(verifier) };
}

/** Split a token from a link into its parts, or null when it can't be one of ours (checked before any query). */
export function parseToken(raw: string): { selector: string; verifier: string } | null {
  const match = TOKEN_PATTERN.exec(raw.trim());
  return match ? { selector: match[1]!, verifier: match[2]! } : null;
}

/** Whether `verifier` hashes to `storedHash`, compared in constant time. */
export function verifierMatches(verifier: string, storedHash: string): boolean {
  const expected = Buffer.from(storedHash, "hex");
  const actual = createHash("sha256").update(verifier).digest();
  // A stored value that isn't a 32-byte hex hash can never match (and timingSafeEqual needs equal lengths).
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}

/** When a token of `kind` issued at `now` stops working. */
export function tokenExpiry(kind: TokenKind, now: Date): Date {
  return new Date(now.getTime() + TOKEN_TTL_MS[kind]);
}

export const isExpired = (expiresAt: Date, now: Date) => now.getTime() >= expiresAt.getTime();
