/**
 * Abuse check for display names and usernames (the word lists are in `blocklist-data.ts`).
 *
 * The text is lowercased and common look-alikes are folded to letters (0 to o, 1 to i, 3 to e, 4 or @ to a,
 * 5 or $ to s, 7 to t). Then two checks run: every word on its own against both lists, and the text with
 * all separators removed against the strong list only, which catches "f u c k" and "fuck_you" without
 * flagging "assistant" or "Scunthorpe".
 */
import { STRONG, WHOLE_WORD } from "./blocklist-data";

const LOOKALIKES: Record<string, string> = {
  "0": "o",
  "1": "i",
  "3": "e",
  "4": "a",
  "5": "s",
  "7": "t",
  "@": "a",
  $: "s",
};

/** Lowercase, drop accents and fold look-alike digits and symbols to letters. */
function fold(text: string): string {
  return text
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[013457@$]/g, (c) => LOOKALIKES[c] ?? c);
}

/** True when the display name or username contains a blocked term (see the module header for how). */
export function containsBlocked(text: string): boolean {
  const folded = fold(text);
  const words = folded.split(/[^a-z]+/).filter(Boolean);
  const wholeWords = new Set(WHOLE_WORD);
  const strong = new Set(STRONG);
  if (words.some((w) => wholeWords.has(w) || strong.has(w))) return true;
  // The username "bobo" is one word; "x_gago_x" splits on the underscore into words and is caught above.
  const squashed = folded.replace(/[^a-z]/g, "");
  return STRONG.some((term) => squashed.includes(term));
}
