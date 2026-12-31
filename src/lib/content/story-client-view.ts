/**
 * Learner-facing view of a story, the only shape of a story the browser receives.
 *
 * Lines are sent whole: reading them is the point. Questions are sent as their prompt and options, never
 * which option is right, and the lines a question is about stay back until it is answered: a missing-word
 * line arrives as the text around the blank (no full line, no English, which would give the word away), an
 * order line as its English and its words shuffled into tiles, and the speaker match as bare quotes. After a
 * right answer the server returns the line (`revealedLine`) for the transcript.
 *
 * Options, tiles and quotes are shuffled with a seed (the attempt id), so the file's order says nothing.
 */
import { tokenize } from "@/lib/grammar/tokenize";
import { normalizeAnswer } from "@/lib/normalize";
import { hash, rng, shuffle } from "@/lib/random";
import type { StoryPayload, StoryStep } from "./story-schema";

/** A speaker id from the story's `speakers`, or null for narration. */
type SpeakerId = string | null;

export type ClientStoryStep =
  | { type: "line"; speaker: SpeakerId; tl: string; en: string }
  | { type: "meaning"; prompt: string; options: string[] }
  | { type: "missing_word"; speaker: SpeakerId; before: string; after: string; options: string[] }
  | { type: "order"; speaker: SpeakerId; en: string; tiles: string[] }
  | { type: "match_speakers"; quotes: string[] };

export type ClientStory = { speakers: { id: string; name: string }[]; steps: ClientStoryStep[] };

/** The text before and after the blanked word (the schema guarantees it occurs exactly once). */
function aroundBlank(tl: string, blank: string): { before: string; after: string } {
  const tokens = tokenize(tl);
  const at = tokens.findIndex((t) => t.word && normalizeAnswer(t.text) === normalizeAnswer(blank));
  const join = (from: number, to?: number) =>
    tokens
      .slice(from, to)
      .map((t) => t.text)
      .join("");
  return { before: join(0, at), after: join(at + 1) };
}

/** The words of a line as tiles: display spelling, punctuation dropped (grading ignores it). */
const wordsOf = (tl: string) =>
  tokenize(tl)
    .filter((t) => t.word)
    .map((t) => t.text);

export function toClientStory(payload: StoryPayload, seed: string): ClientStory {
  const steps = payload.steps.map((step, i): ClientStoryStep => {
    const random = rng(hash(`${seed}:${i}`));
    switch (step.type) {
      case "line":
        return { type: "line", speaker: step.speaker ?? null, tl: step.tl, en: step.en };
      case "meaning":
        return { type: "meaning", prompt: step.prompt, options: shuffle(step.options, random) };
      case "missing_word":
        return {
          type: "missing_word",
          speaker: step.speaker ?? null,
          ...aroundBlank(step.tl, step.blank),
          options: shuffle(step.options, random),
        };
      case "order":
        return {
          type: "order",
          speaker: step.speaker ?? null,
          en: step.en,
          tiles: shuffle([...wordsOf(step.tl), ...(step.distractors ?? [])], random),
        };
      case "match_speakers":
        return {
          type: "match_speakers",
          quotes: shuffle(
            step.quotes.map((q) => q.tl),
            random,
          ),
        };
    }
  });
  return { speakers: payload.speakers.map(({ id, name }) => ({ id, name })), steps };
}

/** The line a missing-word or order question hid, sent once it is answered right; null for other steps. */
export function revealedLine(step: StoryStep): { tl: string; en: string } | null {
  return step.type === "missing_word" || step.type === "order" ? { tl: step.tl, en: step.en } : null;
}
