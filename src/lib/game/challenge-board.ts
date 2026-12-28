/**
 * The speed round's board: five Tagalog tiles on the left and the same five words' English on the
 * right, in different orders. A correct match swaps the pair for a fresh word in the same slots.
 * Pure and seedable so the rules are unit tested; the client component only renders and times it.
 *
 * Words come from a pool the server sent (already deduplicated, so no two tiles share text). Fresh
 * words are drawn from the words not on the board, least recently shown first, so the whole pool is
 * seen before a word comes back.
 */
import { shuffle } from "../random";
import type { ChallengeWord } from "./challenge";

export type Board = {
  left: ChallengeWord[];
  right: ChallengeWord[];
  /** Words not on the board, next to deal first; matched words go to the back. */
  queue: ChallengeWord[];
};

/** A fresh board of up to `size` words from `pool`. */
export function dealBoard(pool: readonly ChallengeWord[], size: number, rand: () => number): Board {
  const order = shuffle(pool, rand);
  const onBoard = order.slice(0, size);
  return { left: shuffle(onBoard, rand), right: shuffle(onBoard, rand), queue: order.slice(size) };
}

/**
 * Try matching the Tagalog tile `tagalogId` with the English tile `englishId` (word ids). A match
 * replaces the word in both columns, in the slots it held; a miss returns the board unchanged.
 */
export function matchOnBoard(board: Board, tagalogId: string, englishId: string): { matched: boolean; board: Board } {
  if (tagalogId !== englishId) return { matched: false, board };
  const leftSlot = board.left.findIndex((w) => w.id === tagalogId);
  const rightSlot = board.right.findIndex((w) => w.id === englishId);
  if (leftSlot < 0 || rightSlot < 0) return { matched: false, board };
  const done = board.left[leftSlot]!;
  // The matched word waits at the back, so a pool as small as the board still keeps it full.
  const queue = [...board.queue, done];
  const fresh = queue.shift()!;
  const left = [...board.left];
  const right = [...board.right];
  left[leftSlot] = fresh;
  right[rightSlot] = fresh;
  return { matched: true, board: { left, right, queue } };
}
