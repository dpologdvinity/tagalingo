import { describe, expect, it } from "vitest";
import {
  WORD_STRENGTH,
  exerciseMentions,
  payloadStrings,
  sortWords,
  wordStanding,
  type WordAnswer,
  type WordRow,
} from "./words";

const NOW = new Date("2026-06-30T12:00:00Z");
const daysAgo = (d: number) => new Date(NOW.getTime() - d * 86_400_000);
const ans = (correct: boolean, d = 0): WordAnswer => ({ correct, answeredAt: daysAgo(d) });

describe("wordStanding", () => {
  it("is new with no answers", () => {
    expect(wordStanding([], NOW)).toEqual({ label: "new", strength: WORD_STRENGTH.initial, attempts: 0 });
  });

  it("calls a first wrong answer weak and a first right answer good, not yet strong", () => {
    expect(wordStanding([ans(false)], NOW).label).toBe("weak");
    expect(wordStanding([ans(true)], NOW).label).toBe("good");
  });

  it("needs several right answers to be strong", () => {
    const right = (n: number) => Array.from({ length: n }, (_, i) => ans(true, n - i));
    expect(wordStanding(right(2), NOW).label).toBe("good");
    expect(wordStanding(right(6), NOW).label).toBe("strong");
  });

  it("folds answers in time order whatever order they arrive in", () => {
    const a = [ans(false, 5), ans(true, 1)];
    expect(wordStanding([...a].reverse(), NOW)).toEqual(wordStanding(a, NOW));
  });

  it("weights recent mistakes: wrong after rights reads weaker than rights after wrong", () => {
    const wrongLast = wordStanding([ans(true, 3), ans(true, 2), ans(false, 1)], NOW).strength;
    const wrongFirst = wordStanding([ans(false, 3), ans(true, 2), ans(true, 1)], NOW).strength;
    expect(wrongLast).toBeLessThan(wrongFirst);
  });

  it("decays with time since the last answer, so an old strong word drifts to good then weak", () => {
    const right = Array.from({ length: 8 }, (_, i) => ans(true, 120 - i));
    expect(wordStanding(right, daysAgo(112)).label).toBe("strong");
    expect(wordStanding(right, NOW).label).not.toBe("strong");
    expect(wordStanding(right, new Date(NOW.getTime() + 365 * 86_400_000)).label).toBe("weak");
  });

  it("ignores answers from the future", () => {
    expect(wordStanding([ans(true, -3)], NOW).attempts).toBe(0);
  });
});

describe("payloadStrings / exerciseMentions", () => {
  it("collects every string in a nested payload", () => {
    expect(payloadStrings({ a: "x", b: ["y", { c: "z" }], n: 3, t: true, u: null }).sort()).toEqual(["x", "y", "z"]);
  });

  it("matches whole words and phrases, ignoring case, accents and punctuation", () => {
    const strings = payloadStrings({ sentence: "Salamat, Ana!", options: ["Hindi"] });
    expect(exerciseMentions("salamat", strings)).toBe(true);
    expect(exerciseMentions("hindi", strings)).toBe(true);
    expect(exerciseMentions("sala", strings)).toBe(false);
    expect(exerciseMentions("salamat ana", payloadStrings({ s: "Salamat, Ana" }))).toBe(true);
    expect(exerciseMentions("", strings)).toBe(false);
  });
});

describe("sortWords", () => {
  const row = (tagalog: string, label: WordRow["label"], strength: number, learnedAt: number): WordRow => ({
    tagalog,
    label,
    strength,
    learnedAt: daysAgo(learnedAt),
  });
  const rows = [
    row("b", "strong", 0.9, 5),
    row("c", "new", 0.4, 1),
    row("a", "weak", 0.2, 9),
    row("d", "good", 0.6, 3),
  ];

  it("weakest first puts weak, then new, then good, then strong", () => {
    expect(sortWords(rows, "weakest").map((r) => r.tagalog)).toEqual(["a", "c", "d", "b"]);
  });
  it("A to Z", () => {
    expect(sortWords(rows, "az").map((r) => r.tagalog)).toEqual(["a", "b", "c", "d"]);
  });
  it("recent puts the latest-learned first", () => {
    expect(sortWords(rows, "recent").map((r) => r.tagalog)).toEqual(["c", "d", "b", "a"]);
  });
});
