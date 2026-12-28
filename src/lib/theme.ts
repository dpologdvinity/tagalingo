/**
 * Colour theme preference. Stored on `User.theme` as a plain string; this module is the only place that
 * says which values are valid, so a stray database value can never reach the page as an attribute.
 */

export const THEMES = ["system", "light", "dark"] as const;
export type Theme = (typeof THEMES)[number];

export const THEME_LABELS: Record<Theme, string> = {
  system: "Match my device",
  light: "Light",
  dark: "Dark",
};

/** Page colours the browser chrome (address bar, status bar) takes; they mirror `--color-seaglass` in globals.css. */
export const THEME_COLORS = { light: "#eef5f4", dark: "#0e1726" } as const;

/** Narrow an unknown value (form field, database column) to a theme, falling back to "system". */
export function parseTheme(value: unknown): Theme {
  return THEMES.find((t) => t === value) ?? "system";
}

/**
 * The `data-theme` attribute for <html>: only an explicit choice sets it. "system" leaves it off, and
 * globals.css then follows `prefers-color-scheme`.
 */
export function themeAttribute(theme: Theme): "light" | "dark" | undefined {
  return theme === "system" ? undefined : theme;
}
