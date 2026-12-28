/**
 * Username rules. A username is the public handle in `/u/<username>`: 3 to 20 characters of a-z, 0-9 and
 * "_", stored lowercase, so "Maria_K" and "maria_k" are the same handle. Pure; uniqueness is the database's
 * job (the unique index on `User.username`).
 */
import { containsBlocked } from "./blocklist";

export const USERNAME_MIN = 3;
export const USERNAME_MAX = 20;
const PATTERN = /^[a-z0-9_]+$/;

/**
 * Handles nobody may take: routes, roles and words that read as official. Checked after lowercasing.
 * Generated and backfilled handles always end in digits or hex, so they can never equal one of these.
 */
export const RESERVED_USERNAMES: ReadonlySet<string> = new Set([
  "achievements",
  "admin",
  "administrator",
  "api",
  "app",
  "auth",
  "chat",
  "contact",
  "demo_learner",
  "followers",
  "following",
  "friends",
  "grammar",
  "guide",
  "help",
  "home",
  "learn",
  "leaderboard",
  "league",
  "login",
  "logout",
  "me",
  "mod",
  "moderator",
  "null",
  "official",
  "practice",
  "privacy",
  "profile",
  "root",
  "search",
  "settings",
  "shop",
  "signup",
  "skills",
  "staff",
  "studio",
  "support",
  "tagalingo",
  "tala",
  "team",
  "terms",
  "undefined",
  "words",
  "u",
  "www",
]);

/** The canonical form of what a learner typed: trimmed, a leading "@" dropped, lowercase. */
export const normalizeUsername = (raw: string): string => raw.trim().replace(/^@/, "").toLowerCase();

export type UsernameCheck = { ok: true; username: string } | { ok: false; error: string };

/** Validate a typed handle and return its canonical form, or a message fit to show the learner. */
export function validateUsername(raw: string): UsernameCheck {
  const username = normalizeUsername(raw);
  if (username.length < USERNAME_MIN || username.length > USERNAME_MAX)
    return { ok: false, error: `Use ${USERNAME_MIN} to ${USERNAME_MAX} characters for your username.` };
  if (!PATTERN.test(username))
    return { ok: false, error: "Usernames can use only letters a-z, numbers and underscores." };
  if (RESERVED_USERNAMES.has(username) || containsBlocked(username))
    return { ok: false, error: "That username isn’t available. Try another." };
  return { ok: true, username };
}

/**
 * A handle to offer a new learner: the letters and digits of their name (at most 12) plus `suffix`, a
 * number the caller varies on a collision. A name with no usable characters, or one that trips the abuse
 * check, falls back to "learner" so a rude name can never become a handle.
 */
export function suggestUsername(name: string, suffix: number): string {
  const letters = name
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "")
    .slice(0, 12);
  const base = letters.length >= 2 && !containsBlocked(letters) ? letters : "learner";
  return `${base}${suffix}`;
}
