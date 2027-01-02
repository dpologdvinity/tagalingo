import { describe, expect, it } from "vitest";
import { storyFixture } from "@/test/story-fixture";
import {
  parseStory,
  parseStoryPayload,
  safeParseStoryPayload,
  storyCounts,
  StoryValidationError,
} from "./story-schema";

type Fixture = ReturnType<typeof storyFixture>;
const withSteps = (edit: (steps: Fixture["steps"]) => unknown[]) => {
  const story = storyFixture();
  return { ...story, steps: edit(story.steps) };
};

describe("parseStory", () => {
  it("accepts a valid story", () => {
    const story = parseStory(storyFixture());
    expect(story.slug).toBe("sa-bahay");
    expect(storyCounts(story.payload)).toEqual({ lines: 8, questions: 4 });
  });

  it("keeps the versioned content (speakers and steps) apart from the metadata", () => {
    const story = parseStory(storyFixture());
    expect(Object.keys(story.payload).sort()).toEqual(["speakers", "steps"]);
    expect(parseStoryPayload(story.payload)).toEqual(story.payload);
  });

  it("rejects a meaning question whose answer is not one of its options", () => {
    const story = withSteps((steps) => steps.map((s) => (s.type === "meaning" ? { ...s, answer: "Nothing" } : s)));
    expect(() => parseStory(story)).toThrow(/answer must be one of the options/);
  });

  it("rejects a missing word that is not among the options", () => {
    const story = withSteps((steps) =>
      steps.map((s) => (s.type === "missing_word" ? { ...s, options: ["Paalam", "Salamat"] } : s)),
    );
    expect(() => parseStory(story)).toThrow(/blank must be one of the options/);
  });

  it("rejects a missing word that is not exactly one word of its line", () => {
    const absent = withSteps((steps) => steps.map((s) => (s.type === "missing_word" ? { ...s, blank: "Gutom!" } : s)));
    expect(() => parseStory(absent)).toThrow(/blank must appear exactly once/);
    const twice = withSteps((steps) =>
      steps.map((s) => (s.type === "missing_word" ? { ...s, blank: "po", options: ["po", "ba"] } : s)),
    );
    expect(() => parseStory(twice)).toThrow(/blank must appear exactly once/);
  });

  it("rejects repeated options", () => {
    const story = withSteps((steps) =>
      steps.map((s) => (s.type === "meaning" ? { ...s, options: ["How Ana is", "how ana is"] } : s)),
    );
    expect(() => parseStory(story)).toThrow(/options must be different/);
  });

  it("rejects an order question with a single word to arrange", () => {
    const story = withSteps((steps) => steps.map((s) => (s.type === "order" ? { ...s, tl: "Salamat!" } : s)));
    expect(() => parseStory(story)).toThrow(/at least two words/);
  });

  it("rejects a line by a speaker the story does not list", () => {
    const story = withSteps((steps) => steps.map((s, i) => (i === 1 ? { ...s, speaker: "kuya" } : s)));
    expect(() => parseStory(story)).toThrow(/speaker "kuya" is not listed/);
  });

  it("rejects repeated speaker ids", () => {
    const story = { ...storyFixture(), speakers: [...storyFixture().speakers, { id: "ana", name: "Ana 2" }] };
    expect(() => parseStory(story)).toThrow(/speaker ids must be unique/);
  });

  it("requires the speaker match to be the last step, once", () => {
    const moved = withSteps((steps) => [steps.at(-1), ...steps.slice(0, -1)]);
    expect(() => parseStory(moved)).toThrow(/ends with exactly one match_speakers/);
    const none = withSteps((steps) => [...steps.slice(0, -1), { type: "line", tl: "Paalam!", en: "Bye!" }]);
    expect(() => parseStory(none)).toThrow(/ends with exactly one match_speakers/);
  });

  it("only matches quotes that the speaker actually said in the story", () => {
    const wrongSpeaker = withSteps((steps) =>
      steps.map((s) =>
        s.type === "match_speakers"
          ? {
              ...s,
              quotes: [
                { speaker: "ana", tl: "Kain tayo!" },
                { speaker: "lola", tl: "Kumusta ka?" },
              ],
            }
          : s,
      ),
    );
    expect(() => parseStory(wrongSpeaker)).toThrow(/"Kain tayo!" is not a line ana says/);
  });

  it("needs quotes from at least two speakers, each quote once", () => {
    const oneSpeaker = withSteps((steps) =>
      steps.map((s) =>
        s.type === "match_speakers"
          ? {
              ...s,
              quotes: [
                { speaker: "lola", tl: "Kain tayo!" },
                { speaker: "lola", tl: "Kumusta ka?" },
              ],
            }
          : s,
      ),
    );
    expect(() => parseStory(oneSpeaker)).toThrow(/at least two speakers/);
    const repeated = withSteps((steps) =>
      steps.map((s) =>
        s.type === "match_speakers"
          ? {
              ...s,
              quotes: [
                { speaker: "lola", tl: "Kain tayo!" },
                { speaker: "lola", tl: "Kain tayo!" },
                { speaker: "ana", tl: "Magandang umaga po!" },
              ],
            }
          : s,
      ),
    );
    expect(() => parseStory(repeated)).toThrow(/quotes must be different/);
  });

  it("refuses a quote or plain line that repeats a hidden line, which would show it before its question", () => {
    const quoted = withSteps((steps) =>
      steps.map((s) =>
        s.type === "match_speakers"
          ? { ...s, quotes: [...(s.quotes ?? []), { speaker: "ana", tl: "Mabuti po. Gutom po ako." }] }
          : s,
      ),
    );
    expect(() => parseStory(quoted)).toThrow(/"Mabuti po\. Gutom po ako\." is hidden until its question/);
    const repeated = withSteps((steps) => [
      ...steps.slice(0, 7),
      { type: "line", speaker: "ana", tl: "Salamat po, Lola!", en: "Thank you, Lola!" },
      ...steps.slice(7),
    ]);
    expect(() => parseStory(repeated)).toThrow(/"Salamat po, Lola!" is hidden until its question/);
  });

  it("holds every story to 8-14 lines and 4-6 questions", () => {
    const short = withSteps((steps) => steps.filter((s, i) => !(s.type === "line" && i < 3)));
    expect(() => parseStory(short)).toThrow(/8 to 14 lines/);
    const quiz = withSteps((steps) => [
      ...steps.slice(0, 4),
      steps[3],
      steps[3],
      steps[3],
      ...steps.slice(4).map((s) => s),
    ]);
    expect(() => parseStory(quiz)).toThrow(/4 to 6 questions/);
  });

  it("rejects a slug that is not lowercase-hyphenated", () => {
    expect(() => parseStory({ ...storyFixture(), slug: "Sa Bahay" })).toThrow(StoryValidationError);
  });
});

describe("safeParseStoryPayload", () => {
  it("returns null for a stored payload that no longer validates", () => {
    expect(safeParseStoryPayload({ speakers: [], steps: [] })).toBeNull();
    expect(safeParseStoryPayload(parseStory(storyFixture()).payload)).not.toBeNull();
  });
});
