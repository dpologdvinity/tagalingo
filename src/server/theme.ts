/**
 * Which theme to render the page in. Signed-in learners get their saved choice, straight from the database,
 * so the very first byte of every page already carries it (no flash, no cookie to keep in sync). Signed-out
 * pages, and any failure to look the learner up, follow the device.
 */
import "server-only";
import { type Theme, parseTheme } from "@/lib/theme";
import { getCurrentUser } from "./session";

export async function getThemePreference(): Promise<Theme> {
  try {
    return parseTheme((await getCurrentUser())?.theme);
  } catch {
    return "system";
  }
}
