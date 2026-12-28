/**
 * Data for the abuse check in `blocklist.ts`: a deliberately modest list of English and Tagalog slurs and
 * strong profanity. It is not a moderation system; it only stops the plainest abuse in display names and
 * usernames. The owner can extend it without touching any logic.
 *
 * Lowercase letters only. See `blocklist.ts` for how each list is matched.
 */

/**
 * Caught inside any single word, so "xxfuckxx" and "bullshit" are found. Only terms that essentially never
 * occur inside a real name or word belong here; anything that does (for example "nazi" in Nazir or "shit" in
 * Kshitij) goes in `WHOLE_WORD` instead.
 */
export const STRONG: readonly string[] = [
  // English
  "fuck",
  "bitch",
  "nigger",
  "nigga",
  "faggot",
  "retard",
  "whore",
  "pussy",
  "asshole",
  "bastard",
  "hitler",
  "bullshit",
  "shithead",
  "shitty",
  // Tagalog
  "putangina",
  "putang",
  "tangina",
  "tarantado",
  "pakyu",
  "pakshet",
  "hindot",
  "kantot",
  "pekpek",
];

/** Counted only as a whole word (or the whole username), to avoid flagging innocent longer words and names. */
export const WHOLE_WORD: readonly string[] = [
  // English
  "shit",
  "cunt",
  "slut",
  "nazi",
  "rapist",
  "dick",
  "cock",
  "cum",
  "ass",
  "tits",
  "rape",
  // Tagalog
  "burat",
  "tamod",
  "gago",
  "bobo",
  "ulol",
  "puta",
  "puki",
];
