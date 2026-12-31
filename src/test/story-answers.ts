/**
 * Test-only (never imported by app code): the answer the story player would send for a question, right or
 * wrong, built from the stored question (integration tests read it from the database, e2e tests too).
 */
import type { StoryQuestion } from "@/lib/content/story-schema";

/** The right answer, in the shape `gradeStoryAnswer` reads. */
export function correctStoryAnswer(question: StoryQuestion): unknown {
  switch (question.type) {
    case "meaning":
      return { choice: question.answer };
    case "missing_word":
      return { choice: question.blank };
    case "order":
      return { tokens: question.tl.split(/\s+/) };
    case "match_speakers":
      return { matches: question.quotes.map((q) => ({ quote: q.tl, speaker: q.speaker })) };
  }
}

/** A wrong answer of the right shape. */
export function wrongStoryAnswer(question: StoryQuestion): unknown {
  switch (question.type) {
    case "meaning":
      return { choice: question.options.find((o) => o !== question.answer) };
    case "missing_word":
      return { choice: question.options.find((o) => o !== question.blank) };
    case "order":
      return { tokens: question.tl.split(/\s+/).reverse() };
    case "match_speakers":
      return { matches: question.quotes.map((q) => ({ quote: q.tl, speaker: "nobody" })) };
  }
}
