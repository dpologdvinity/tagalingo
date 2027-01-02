import { describe, expect, it } from "vitest";
import { storyFixture } from "@/test/story-fixture";
import { loadCourseFile } from "./course";
import { CONTENT_DIR, COURSE_FILE } from "./paths";
import { readShippedStories } from "./shipped";
import { parseStory } from "./story-schema";
import { revealedLine, toClientStory } from "./story-client-view";

const payload = parseStory(storyFixture()).payload;
const client = toClientStory(payload, "attempt-1");
const json = JSON.stringify(client);

describe("toClientStory", () => {
  it("sends lines whole, with their speaker and English", () => {
    expect(client.steps[1]).toEqual({ type: "line", speaker: "ana", tl: "Magandang umaga po!", en: "Good morning!" });
    expect(client.steps[0]).toMatchObject({ type: "line", speaker: null });
    expect(client.speakers).toEqual(payload.speakers);
  });

  it("sends a meaning question's prompt and options, never which one is right", () => {
    expect(client.steps[3]).toEqual({
      type: "meaning",
      prompt: "What does Lola ask?",
      options: expect.arrayContaining(["How Ana is", "Where Ana is"]),
    });
    expect(json).not.toMatch(/"answer"|"blank"|"alternates"|"distractors"|"quotes":\[\{/);
  });

  it("sends a missing word's line around the blank, without the line or its English", () => {
    expect(client.steps[4]).toEqual({
      type: "missing_word",
      speaker: "ana",
      before: "Mabuti po. ",
      after: " po ako.",
      options: expect.arrayContaining(["Gutom", "Paalam", "Salamat"]),
    });
    expect(json).not.toContain("Mabuti po. Gutom po ako.");
    expect(json).not.toContain("I'm hungry");
  });

  it("sends an order question as its English and the words shuffled, without the line", () => {
    const step = client.steps[6];
    expect(step).toMatchObject({ type: "order", speaker: "ana", en: "Thank you, Lola!" });
    expect(step.type === "order" && [...step.tiles].sort()).toEqual(["Lola", "Salamat", "po"]);
    expect(json).not.toContain("Salamat po, Lola!");
  });

  it("sends the speaker match as bare quotes, without who said them", () => {
    const step = client.steps[9];
    expect(step.type === "match_speakers" && [...step.quotes].sort()).toEqual(["Kain tayo!", "Magandang umaga po!"]);
  });

  it("shuffles the same way for the same seed", () => {
    expect(toClientStory(payload, "attempt-1")).toEqual(client);
  });
});

describe("revealedLine", () => {
  it("gives the whole line of a missing-word or order question once it is answered", () => {
    expect(revealedLine(payload.steps[4])).toEqual({ tl: "Mabuti po. Gutom po ako.", en: "I'm fine. I'm hungry." });
    expect(revealedLine(payload.steps[6])).toEqual({ tl: "Salamat po, Lola!", en: "Thank you, Lola!" });
    expect(revealedLine(payload.steps[3])).toBeNull();
  });
});

describe("the shipped stories' client view", () => {
  it("never carries a hidden line, its English or another accepted order", () => {
    for (const story of readShippedStories(loadCourseFile(COURSE_FILE), CONTENT_DIR)) {
      const sent = JSON.stringify(toClientStory(story.payload, "seed"));
      for (const step of story.payload.steps) {
        if (step.type !== "missing_word" && step.type !== "order") continue;
        const hidden = step.type === "missing_word" ? [step.tl, step.en] : [step.tl, ...(step.alternates ?? [])];
        for (const text of hidden) expect(sent, `${story.slug} sends "${text}"`).not.toContain(JSON.stringify(text));
      }
    }
  });
});
