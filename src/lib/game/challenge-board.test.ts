import { describe, expect, it } from "vitest";
import type { ChallengeWord } from "./challenge";
import { dealBoard, matchOnBoard, type Board } from "./challenge-board";
import { rng } from "../random";

/** A seeded `randInt`, so the board tests are deterministic. */
const seeded = (seed: number) => {
  const r = rng(seed);
  return (max: number) => Math.floor(r() * max);
};

const word = (i: number): ChallengeWord => ({ id: `w${i}`, tagalog: `tl${i}`, english: `en${i}` });
const pool = (n: number) => Array.from({ length: n }, (_, i) => word(i));
const ids = (words: readonly ChallengeWord[]) => words.map((w) => w.id).sort();

describe("dealBoard", () => {
  it("deals `size` words on both sides, the same set, in independent orders", () => {
    const board = dealBoard(pool(20), 5, seeded(1));
    expect(board.left).toHaveLength(5);
    expect(board.right).toHaveLength(5);
    expect(ids(board.left)).toEqual(ids(board.right));
    expect(new Set(ids(board.left)).size).toBe(5);
  });

  it("deals fewer words when the pool is smaller than the board", () => {
    expect(dealBoard(pool(3), 5, seeded(1)).left).toHaveLength(3);
  });
});

describe("matchOnBoard", () => {
  it("a right pair removes the word from both sides and deals a new one elsewhere", () => {
    const board = dealBoard(pool(20), 5, seeded(2));
    const target = board.left[2]!;
    const next = matchOnBoard(board, target.id, target.id, seeded(9));
    expect(next.matched).toBe(true);
    expect(next.board.left).toHaveLength(5);
    expect(next.board.right).toHaveLength(5);
    expect(ids(next.board.left)).toEqual(ids(next.board.right));
    expect(next.board.left.map((w) => w.id)).not.toContain(target.id);
    expect(next.board.left.filter((w) => w.id === target.id)).toHaveLength(0);
    expect(new Set(ids(next.board.left)).size).toBe(5);
  });

  it("a wrong pair changes nothing", () => {
    const board = dealBoard(pool(20), 5, seeded(2));
    const next = matchOnBoard(board, board.left[0]!.id, board.left[1]!.id, seeded(9));
    expect(next).toEqual({ matched: false, board });
  });

  it("keeps the board full and unique through a whole round on a pool as small as the board", () => {
    let board: Board = dealBoard(pool(5), 5, seeded(4));
    for (let i = 0; i < 200; i++) {
      const w = board.left[i % board.left.length]!;
      const r = matchOnBoard(board, w.id, w.id, seeded(9));
      expect(r.matched).toBe(true);
      board = r.board;
      expect(board.left).toHaveLength(5);
      expect(new Set(ids(board.left)).size).toBe(5);
      expect(ids(board.left)).toEqual(ids(board.right));
    }
  });

  it("eventually shows every word of a larger pool before repeating one", () => {
    let board: Board = dealBoard(pool(12), 5, seeded(6));
    const seen = new Set(board.left.map((w) => w.id));
    for (let i = 0; i < 7; i++) {
      const w = board.left[0]!;
      board = matchOnBoard(board, w.id, w.id, seeded(9)).board;
      board.left.forEach((x) => seen.add(x.id));
    }
    expect(seen.size).toBe(12);
  });

  it("never puts the fresh pair in the slots just tapped, whatever the pool size", () => {
    for (const poolSize of [6, 8, 30]) {
      for (let seed = 1; seed <= 40; seed++) {
        const rand = seeded(seed);
        const board = dealBoard(pool(poolSize), 5, rand);
        const target = board.left[2]!;
        const rightSlot = board.right.findIndex((w) => w.id === target.id);
        const next = matchOnBoard(board, target.id, target.id, rand).board;
        const before = new Set(ids(board.left));
        const fresh = next.left.find((w) => !before.has(w.id))!;
        // The fresh word is in neither tapped slot, so tapping them again cannot match it.
        expect(next.left[2]!.id).not.toBe(fresh.id);
        expect(next.right[rightSlot]!.id).not.toBe(fresh.id);
        expect(next.left[2]!.id).not.toBe(target.id);
        expect(next.right[rightSlot]!.id).not.toBe(target.id);
      }
    }
  });

  it("a learner who keeps tapping the same two positions cannot keep matching", () => {
    for (const poolSize of [6, 8, 30]) {
      let board: Board = dealBoard(pool(poolSize), 5, seeded(11));
      const rand = seeded(12);
      let hits = 0;
      for (let i = 0; i < 300; i++) {
        const r = matchOnBoard(board, board.left[0]!.id, board.right[0]!.id, rand);
        if (r.matched) hits++;
        board = r.board;
      }
      // Blind tapping of fixed slots should match about one time in five, nowhere near always.
      expect(hits).toBeLessThan(120);
    }
  });
});
