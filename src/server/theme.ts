/**
 * Which theme to render the page in. Signed-in learners get their saved choice, straight from the database,
 * so the very first byte of every page already carries it (no flash, no cookie to keep in sync). Signed-out
 * pages, and any failure to look the learner up, follow the device.
 *
 * Note: `getCurrentUser` also settles streak freezes lazily (a possible write), so every page, including the
 * public /privacy, /terms and /offline, does that for a signed-in visitor. It is idempotent and cached per request.
 */
import "server-only";
import { unstable_rethrow } from "next/navigation";
import { type Theme, parseTheme } from "@/lib/theme";
import { getCurrentUser } from "./session";

export async function getThemePreference(): Promise<Theme> {
  try {
    return parseTheme((await getCurrentUser())?.theme);
  } catch (err) {
    // Next signals (dynamic-rendering bailout, redirect, not-found) travel as errors and must not be swallowed.
    unstable_rethrow(err);
    return "system";
  }
}
