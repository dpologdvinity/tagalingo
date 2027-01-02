import { describe, expect, it } from "vitest";
import { parseStory, type StoryQuestion } from "@/lib/content/story-schema";
import { storyFixture } from "@/test/story-fixture";
import {
  firstTryCorrect,
  gradeStoryAnswer,
  questionSteps,
  storyState,
  unansweredQuestions,
  unlockHint,
  type StoryAnswerRow,
} from "./stories";

const payload = parseStory(storyFixture()).payload;
const question = <T extends StoryQuestion["type"]>(type: T) =>
  payload.steps.find((s) => s.type === type) as Extract<StoryQuestion, { type: T }>;

describe("questionSteps", () => {
  it("lists the step index of every question, in order", () => {
    expect(questionSteps(payload)).toEqual([3, 4, 6, 9]);
  });
});

describe("gradeStoryAnswer", () => {
  it("grades a meaning question by the chosen option", () => {
    expect(gradeStoryAnswer(question("meaning"), { choice: "How Ana is" })).toEqual({ correct: true });
    expect(gradeStoryAnswer(question("meaning"), { choice: "Where Ana is" })).toEqual({ correct: false });
  });

  it("grades a missing word ignoring case and accents", () => {
    expect(gradeStoryAnswer(question("missing_word"), { choice: "gutom" }).correct).toBe(true);
    expect(gradeStoryAnswer(question("missing_word"), { choice: "Gútom" }).correct).toBe(true);
    expect(gradeStoryAnswer(question("missing_word"), { choice: "Paalam" }).correct).toBe(false);
  });

  it("grades an order question against the line and its alternates, ignoring punctuation", () => {
    const q = question("order");
    expect(gradeStoryAnswer(q, { tokens: ["Salamat", "po", "Lola"] }).correct).toBe(true);
    expect(gradeStoryAnswer(q, { tokens: ["Lola", "salamat", "po"] }).correct).toBe(true);
    expect(gradeStoryAnswer(q, { tokens: ["po", "Salamat", "Lola"] }).correct).toBe(false);
  });

  it("grades a speaker match as a whole and names the quotes matched wrongly", () => {
    const q = question("match_speakers");
    const right = [
      { quote: "Kain tayo!", speaker: "lola" },
      { quote: "Magandang umaga po!", speaker: "ana" },
    ];
    expect(gradeStoryAnswer(q, { matches: right })).toEqual({ correct: true });
    expect(
      gradeStoryAnswer(q, {
        matches: [
          { quote: "Kain tayo!", speaker: "ana" },
          { quote: "Magandang umaga po!", speaker: "ana" },
        ],
      }),
    ).toEqual({ correct: false, wrongQuotes: ["Kain tayo!"] });
    // A quote left out is wrong too.
    expect(gradeStoryAnswer(q, { matches: right.slice(1) })).toEqual({ correct: false, wrongQuotes: ["Kain tayo!"] });
  });

  it("treats a malformed answer as wrong, never as an error", () => {
    for (const answer of [null, "Gutom", { choice: 3 }, { tokens: "Salamat po" }, { matches: [{ quote: 1 }] }]) {
      expect(gradeStoryAnswer(question("meaning"), answer).correct).toBe(false);
      expect(gradeStoryAnswer(question("missing_word"), answer).correct).toBe(false);
      expect(gradeStoryAnswer(question("order"), answer).correct).toBe(false);
      expect(gradeStoryAnswer(question("match_speakers"), answer).correct).toBe(false);
    }
  });
});

const row = (step: number, correct: boolean): StoryAnswerRow => ({ step, correct });

describe("firstTryCorrect", () => {
  it("counts the questions whose first answer was right", () => {
    const rows = [row(3, true), row(4, false), row(4, true), row(6, true), row(9, false), row(9, true)];
    expect(firstTryCorrect(payload, rows)).toBe(2);
  });
});

describe("unansweredQuestions", () => {
  it("lists the questions still without a right answer", () => {
    expect(unansweredQuestions(payload, [row(3, true), row(4, false)])).toEqual([4, 6, 9]);
    expect(unansweredQuestions(payload, [row(3, true), row(4, true), row(6, true), row(9, true)])).toEqual([]);
  });
});

describe("storyState", () => {
  it("locks a story until the first lesson of its unit is complete", () => {
    expect(storyState({ unitStarted: false, completed: false })).toBe("locked");
    expect(storyState({ unitStarted: true, completed: false })).toBe("open");
  });

  it("keeps a finished story finished", () => {
    expect(storyState({ unitStarted: true, completed: true })).toBe("completed");
    // Progress outlives unlocks (a learner's placement could be redone); a read story stays readable.
    expect(storyState({ unitStarted: false, completed: true })).toBe("completed");
  });
});

describe("unlockHint", () => {
  it("names the lesson that unlocks the story", () => {
    expect(unlockHint({ lessonTitle: "Hello and thanks", unitTitle: "Unang Hakbang" })).toBe(
      "Finish “Hello and thanks”, the first lesson of Unang Hakbang, to unlock it.",
    );
  });
});
