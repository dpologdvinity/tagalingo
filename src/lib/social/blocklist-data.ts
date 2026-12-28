/**
 * Data for the abuse check in `blocklist.ts`: a deliberately modest list of English and Tagalog slurs and
 * strong profanity. It is not a moderation system; it only stops the plainest abuse in display names and
 * usernames. The owner can extend it without touching any logic.
 *
 * Lowercase, letters and digits only. `STRONG` terms are specific enough to be caught inside a longer
 * string ("xxfuckxx"); `WHOLE_WORD` terms are short or common as parts of ordinary words, so they only
 * count when they stand alone as a word of a display name or are the whole username.
 */

/** Caught anywhere in a name once spacing, punctuation and common digit/symbol swaps are removed. */
export const STRONG: readonly string[] = [
  // English
  "fuck",
  "shit",
  "bitch",
  "nigger",
  "nigga",
  "faggot",
  "retard",
  "whore",
  "slut",
  "pussy",
  "asshole",
  "bastard",
  "rapist",
  "nazi",
  "hitler",
  // Tagalog
  "putangina",
  "putang",
  "tangina",
  "tarantado",
  "pakyu",
  "pakshet",
  "hindot",
  "kantot",
  "burat",
  "pekpek",
  "tamod",
];

/** Counted only as a whole word (or the whole username), to avoid flagging innocent longer words. */
export const WHOLE_WORD: readonly string[] = [
  // English
  "dick",
  "cock",
  "cum",
  "ass",
  "tits",
  "rape",
  "cunt",
  // Tagalog
  "gago",
  "gaga",
  "bobo",
  "ulol",
  "puta",
  "puki",
  "titi",
  "tae",
  "inutil",
];
