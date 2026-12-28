import { describe, expect, it } from "vitest";
import type { MessagesClient } from "@/lib/content/generators/claude";
import { parseExercise } from "@/lib/content/schema";
import { gradeAnswer } from "@/lib/game/grading";
import { assembleExplanation } from "./assemble";
import {
  clipWords,
  ClaudeWriter,
  EXPLAIN_MAX_WORDS,
  EXPLAIN_MODEL,
  explanationPrompt,
  selectExplanationWriter,
  withWrittenText,
} from "./claude";
import { gatherFacts } from "./facts";
import type { PatternFact } from "./types";

const pattern: PatternFact = {
  slug: "ng-object",
  title: "ng before the object",
  rule: "The thing an actor-focus verb acts on takes ng.",
  examples: [["Kumain ako ng isda.", "I ate fish."]],
};
const ex = parseExercise("word_bank", {
  prompt: "I ate fish.",
  promptLang: "en",
  answer: ["Kumain", "ako", "ng", "isda"],
  distractors: ["sa"],
});
const answer = { tokens: ["Kumain", "ako", "sa", "isda"] };
const facts = gatherFacts(ex, answer, gradeAnswer(ex, answer), {
  patterns: [pattern],
  glossary: [{ tl: "isda", en: "fish" }],
});
const draft = assembleExplanation(facts);

/** A fake client that records its calls and answers with `text` through the forced tool. */
function fakeClient(reply: unknown) {
  const calls: Parameters<MessagesClient["messages"]["create"]>[0][] = [];
  const client: MessagesClient = {
    messages: {
      create: async (params) => {
        calls.push(params);
        return { content: [{ type: "tool_use", name: "explain", input: reply }] };
      },
    },
  };
  return { client, calls };
}

describe("explanationPrompt", () => {
  it("grounds the model in the facts and the rule-based draft, quoting the answer as data", () => {
    const prompt = explanationPrompt(facts, draft);
    expect(prompt).toContain('Task: Translate "I ate fish."');
    expect(prompt).toContain('Accepted answer: "Kumain ako ng isda"');
    expect(prompt).toContain("Graded: wrong");
    expect(prompt).toContain("You wrote sa where the answer has ng.");
    expect(prompt).toContain("ng before the object: The thing an actor-focus verb acts on takes ng.");
    expect(prompt).toContain("Course words:\n- isda: fish");
  });

  it("quotes the answer the way the grader normalises it, so one cached text serves every spelling", () => {
    const variant = { ...facts, given: "KUMAIN ako, sa isda!" };
    expect(explanationPrompt(variant, draft)).toBe(explanationPrompt(facts, draft));
    expect(explanationPrompt(facts, draft)).toContain('Learner\'s answer: "kumain ako sa isda"');
  });

  it("cuts a very long answer so it can't crowd out the facts", () => {
    const long = { ...facts, given: "x".repeat(1000) };
    expect(explanationPrompt(long, draft).length).toBeLessThan(1500);
  });
});

describe("clipWords", () => {
  it("keeps short text and cuts long text at a word boundary with an ellipsis", () => {
    expect(clipWords("  Short  and sweet. ", 80)).toBe("Short and sweet.");
    expect(clipWords("one two three four", 3)).toBe("one two three…");
  });
});

describe("ClaudeWriter", () => {
  it("asks the model through a forced tool and returns its text, clipped to the word cap", async () => {
    const long = Array.from({ length: 100 }, (_, i) => `w${i}`).join(" ");
    const { client, calls } = fakeClient({ text: long });
    const text = await new ClaudeWriter({ client, model: "m" }).write(facts, draft);
    expect(text.split(" ")).toHaveLength(EXPLAIN_MAX_WORDS);
    expect(calls[0]).toMatchObject({ model: "m", tool_choice: { type: "tool", name: "explain" } });
    expect(calls[0].max_tokens).toBeLessThanOrEqual(400);
    expect(calls[0].system).toMatch(/only the facts/i);
  });

  it("throws on a malformed or empty reply, so the caller falls back to the rules", async () => {
    for (const reply of [{}, { text: "   " }, { text: 42 }]) {
      const writer = new ClaudeWriter({ client: fakeClient(reply).client, model: "m" });
      await expect(writer.write(facts, draft)).rejects.toThrow();
    }
  });
});

describe("withWrittenText", () => {
  it("swaps the summary for the written text and keeps the pattern links and example", () => {
    const written = withWrittenText(draft, "Use ng for the thing eaten.");
    expect(written).toEqual({ ...draft, summary: "Use ng for the thing eaten.", details: [], source: "claude" });
  });
});

describe("selectExplanationWriter", () => {
  it("is off without a key or with EXPLAINER=stub, and Claude otherwise", () => {
    expect(selectExplanationWriter({})).toBeNull();
    expect(selectExplanationWriter({ ANTHROPIC_API_KEY: "k", EXPLAINER: "stub" })).toBeNull();
    expect(selectExplanationWriter({ EXPLAINER: "claude" })).toBeNull();
    expect(selectExplanationWriter({ ANTHROPIC_API_KEY: "k" })?.model).toBe(EXPLAIN_MODEL);
  });
});
