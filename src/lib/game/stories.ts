/**
 * Story rules: grading a comprehension question, which questions are still open, the first-try score and
 * when a story unlocks. Pure; the server (`src/server/stories.ts`) loads the rows, grades under the learner
 * lock and pays XP through `xpForStory` (`./xp`).
 *
 * Answers, as the player sends them:
 *   meaning, missing_word   { choice: string }                            the option picked (its text)
 *   order                   { tokens: string[] }                          the tiles in the order placed
 *   match_speakers          { matches: { quote: string; speaker: string }[] }  a speaker id for each quote
 *
 * Options and quotes are named by their text, not their position, so grading never depends on how the
 * client view shuffled them. Stories have no hearts: a wrong answer is retried until it is right, and every
 * wrong try counts as a mistake (which costs the "No mistakes" bonus of a first read).
 */
import type { StoryPayload, StoryQuestion } from "@/lib/content/story-schema";
import { normalizeAnswer } from "@/lib/normalize";

/** What grading says: right or wrong, and for a speaker match which quotes were matched wrongly. */
export type StoryGrade = { correct: boolean; wrongQuotes?: string[] };

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null;
const isStrings = (v: unknown): v is string[] => Array.isArray(v) && v.every((x) => typeof x === "string");

/** The chosen option's text, or null when the answer is not `{ choice: string }`. */
const choiceOf = (answer: unknown) => (isRecord(answer) && typeof answer.choice === "string" ? answer.choice : null);

/** Grade one answer to a question step. A malformed answer is wrong, never an error. */
export function gradeStoryAnswer(question: StoryQuestion, answer: unknown): StoryGrade {
  switch (question.type) {
    case "meaning":
      return { correct: choiceOf(answer) === question.answer };
    case "missing_word": {
      const choice = choiceOf(answer);
      return { correct: choice !== null && normalizeAnswer(choice) === normalizeAnswer(question.blank) };
    }
    case "order": {
      const tokens = isRecord(answer) && isStrings(answer.tokens) ? answer.tokens : null;
      if (!tokens) return { correct: false };
      const given = normalizeAnswer(tokens.join(" "));
      return { correct: [question.tl, ...(question.alternates ?? [])].some((s) => normalizeAnswer(s) === given) };
    }
    case "match_speakers": {
      const raw = isRecord(answer) && Array.isArray(answer.matches) ? answer.matches : [];
      const said = new Map<string, string>();
      for (const m of raw)
        if (isRecord(m) && typeof m.quote === "string" && typeof m.speaker === "string") said.set(m.quote, m.speaker);
      const wrongQuotes = question.quotes.filter((q) => said.get(q.tl) !== q.speaker).map((q) => q.tl);
      return wrongQuotes.length ? { correct: false, wrongQuotes } : { correct: true };
    }
  }
}

/** Step indexes of a story's questions, in reading order. */
export function questionSteps(payload: Pick<StoryPayload, "steps">): number[] {
  return payload.steps.flatMap((s, i) => (s.type === "line" ? [] : [i]));
}

/** One stored answer, oldest first: which question step it answered and whether it was right. */
export type StoryAnswerRow = { step: number; correct: boolean };

/** Questions whose first answer was right: the story's score, kept as the learner's best. */
export function firstTryCorrect(payload: Pick<StoryPayload, "steps">, rows: readonly StoryAnswerRow[]): number {
  return questionSteps(payload).filter((step) => rows.find((r) => r.step === step)?.correct === true).length;
}

/** Questions without a right answer yet; a story can be completed once this is empty. */
export function unansweredQuestions(payload: Pick<StoryPayload, "steps">, rows: readonly StoryAnswerRow[]): number[] {
  return questionSteps(payload).filter((step) => !rows.some((r) => r.step === step && r.correct));
}

/** A story on the Stories page: locked, open to read, or read at least once. */
export type StoryState = "locked" | "open" | "completed";

/**
 * A story unlocks when the first lesson of its unit is complete (played, or unlocked by a placement or
 * test-out: either way the learner has reached the unit). A story read once stays readable.
 */
export function storyState(input: { unitStarted: boolean; completed: boolean }): StoryState {
  if (input.completed) return "completed";
  return input.unitStarted ? "open" : "locked";
}

/** Why a locked story is locked, naming the lesson that opens it. */
export function unlockHint(input: { lessonTitle: string; unitTitle: string }): string {
  return `Finish “${input.lessonTitle}”, the first lesson of ${input.unitTitle}, to unlock it.`;
}
