/**
 * Abuse check for display names and usernames (the word lists are in `blocklist-data.ts`).
 *
 * It works on words, never on the whole text squashed together, so a name that merely contains a blocked
 * string across or inside words ("Nazir", "Kshitij", "Josh Iturralde") passes. The text is lowercased and
 * accents dropped, then split into tokens on anything that is not a letter or digit. For each token:
 *   - a trailing run of digits is dropped ("josh1745" is "josh", so a generated handle never trips the check);
 *   - look-alike symbols between letters ("b!tch", "a$$hole") are read as letters first (see `normalize`);
 *   - the remaining look-alike digits are folded to letters (0 o, 1 i, 3 e, 4 a, 5 s, 7 t), so "sh1t" is caught;
 *   - the token is blocked if it equals a word on either list, or contains a `STRONG` term.
 * Spaced-out spellings are caught two ways: two adjacent tokens that join into exactly one term ("Tang-ina"),
 * and a run of single-letter tokens ("f u c k", "f.u.c.k").
 */
import { STRONG, WHOLE_WORD } from "./blocklist-data";

const LOOKALIKES: Record<string, string> = { "0": "o", "1": "i", "3": "e", "4": "a", "5": "s", "7": "t" };
const WORDS: ReadonlySet<string> = new Set([...STRONG, ...WHOLE_WORD]);

/**
 * Lowercase, drop accents, and read look-alike symbols as letters: "@" a, "$" s, "!" i and "+" t between
 * letters ("b!tch", "sh!t", "a$$hole", "tarantado"-style "+"), plus a "$" that starts a word ("$hit").
 * Symbols at the edges ("Maria!", "@gago") stay separators, so ordinary punctuation never changes a name.
 */
function normalize(text: string): string {
  return text
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/(?<=[a-z])@(?=[a-z])/g, "a")
    .replace(/(?<=[a-z])\$+(?=[a-z])/g, (run) => "s".repeat(run.length))
    .replace(/(?<![a-z0-9])\$(?=[a-z])/g, "s")
    .replace(/(?<=[a-z])!(?=[a-z])/g, "i")
    .replace(/(?<=[a-z])\+(?=[a-z])/g, "t");
}

/** The letters of one token: trailing digits removed, other digits read as the letters they imitate. */
function letters(token: string): string {
  return token.replace(/\d+$/, "").replace(/[013457]/g, (d) => LOOKALIKES[d]);
}

/** True when the display name or username contains a blocked term (see the module header for how). */
export function containsBlocked(text: string): boolean {
  const tokens = normalize(text)
    .split(/[^a-z0-9]+/)
    .filter(Boolean)
    .map(letters)
    .filter(Boolean);

  if (tokens.some((t) => WORDS.has(t) || STRONG.some((term) => t.includes(term)))) return true;
  // "tang-ina": two neighbours that make exactly one term.
  if (tokens.some((t, i) => i > 0 && WORDS.has(tokens[i - 1] + t))) return true;
  // "f u c k": a run of single letters that spells or contains a strong term.
  const runs = tokens.join(" ").match(/(?:^| )(?:[a-z] )*[a-z](?= |$)/g) ?? [];
  return runs.some((run) => {
    const joined = run.replace(/ /g, "");
    return joined.length > 1 && (WORDS.has(joined) || STRONG.some((term) => joined.includes(term)));
  });
}
