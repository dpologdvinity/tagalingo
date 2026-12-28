/**
 * The timed word-match challenge ("speed round"): the rules the server enforces. Pure; the server
 * (`src/server/challenge.ts`) stores a round at its start and judges the finish with `validateFinish`.
 *
 * The client keeps its own score, so nothing it sends is trusted: the finish must arrive when the window
 * could really have ended (not before, and not long after), and the score is capped by what a human can
 * physically do. XP is small, capped per round and per day so a bot gains little, and a round pays once.
 */

/** Tunable numbers. Pinned by a test so a change is deliberate. */
export const CHALLENGE = {
  /** Round length when `CHALLENGE_SECONDS` is unset. */
  defaultSeconds: 60,
  /** Shortest round `CHALLENGE_SECONDS` may set (the end-to-end tests use it). */
  minSeconds: 10,
  /** Fastest plausible time for one match (two taps), the basis of the score cap. */
  minMsPerPair: 400,
  /** Slack for the client clock starting after the server's, so an honest finish is never "early". */
  earlyToleranceMs: 1500,
  /** Slack for a slow network after the window closes; later than this the round is void. */
  graceMs: 15_000,
  pairsPerXp: 2,
  /** Most XP one round pays (before a boost). */
  maxXp: 10,
  /** Rounds per local day that pay XP; later rounds still count for the personal best. */
  xpRoundsPerDay: 5,
  /** Pairs on the board at once. */
  boardSize: 5,
  /** Fewest distinct learned words a round needs: more than the board shows, so a fresh word is always another one. */
  minWords: 8,
  /** Most words sent to the client for one round (pairs replenish from this pool). */
  poolSize: 80,
} as const;

export type FinishCheck =
  { ok: true; score: number; capped: boolean } | { ok: false; code: "too_early" | "too_late" | "invalid" };

/** Judge a finish: timing against the server-recorded start, then cap the claimed score. */
export function validateFinish(input: {
  startedAt: Date;
  finishedAt: Date;
  durationMs: number;
  claimed: number;
}): FinishCheck {
  const { startedAt, finishedAt, durationMs, claimed } = input;
  if (!Number.isInteger(claimed) || claimed < 0) return { ok: false, code: "invalid" };
  const elapsed = finishedAt.getTime() - startedAt.getTime();
  if (elapsed < durationMs - CHALLENGE.earlyToleranceMs) return { ok: false, code: "too_early" };
  if (elapsed > durationMs + CHALLENGE.graceMs) return { ok: false, code: "too_late" };
  // Only the window itself counts: arriving a few seconds late buys no extra matches.
  const possible = Math.floor(Math.min(elapsed, durationMs) / CHALLENGE.minMsPerPair);
  const score = Math.min(claimed, possible);
  return { ok: true, score, capped: score < claimed };
}

/** Base XP for a round of `score` pairs, given how many earlier rounds already paid XP today. */
export function challengeXp(score: number, paidRoundsToday: number): number {
  if (paidRoundsToday >= CHALLENGE.xpRoundsPerDay) return 0;
  return Math.min(Math.floor(score / CHALLENGE.pairsPerXp), CHALLENGE.maxXp);
}

/** A word as the round shows it; Tagalog and English are public course data. */
export type ChallengeWord = { id: string; tagalog: string; english: string };

/**
 * Keep the first of any words that share a Tagalog or an English text (case-insensitive): two tiles
 * with the same text would make a match ambiguous.
 */
export function dedupeWords<T extends ChallengeWord>(words: readonly T[]): T[] {
  const tagalog = new Set<string>();
  const english = new Set<string>();
  const kept: T[] = [];
  for (const w of words) {
    const tl = w.tagalog.trim().toLowerCase();
    const en = w.english.trim().toLowerCase();
    if (tagalog.has(tl) || english.has(en)) continue;
    tagalog.add(tl);
    english.add(en);
    kept.push(w);
  }
  return kept;
}
