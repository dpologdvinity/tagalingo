/**
 * "Explain my answer": why one graded answer was right or wrong.
 *
 * Answer secrecy: an explanation names the accepted answer, so it is given only for an answer the
 * server has already graded for this learner. The request names the attempt, the exercise and the
 * `requestId` of the Check press; the stored `AttemptAnswer` row with all three (in an attempt of this
 * learner) is the proof of grading, and its stored answer, not anything the client sends now, is what
 * gets explained. Test attempts (placement, checkpoint, test-out) are refused like a missing answer:
 * their screens never say right or wrong. A Legendary run is refused the same way until it is over
 * (completed or failed), and while a newer run of the same unit is live, since a new draw can repeat an
 * exercise: an explanation mid-run would be the hint the run goes without. Afterwards its
 * graded answers explain like a lesson's, from the results screen.
 *
 * An answer stays explainable through the attempt it was graded in, even while a later attempt serves
 * the same exercise unanswered. That reveals nothing new: the first attempt's feedback sheet already
 * showed the correct answer.
 *
 * The facts come from the course itself: the exercise, its pattern cards, the approved verb tables and
 * the word list (for meanings).
 *
 * Every request counts against the learner's `explain` bucket. With a writer (Claude), a cached text
 * for the same exercise and normalised answer is reused; otherwise a fresh one spends the learner's
 * `explainClaude` budget and the app-wide daily one (`EXPLAIN_CLAUDE_DAILY_MAX`, default 500). A spent budget, a timeout or any failure falls back to the rule-based text.
 */
import "server-only";
import { createHash } from "node:crypto";
import { db } from "@/lib/db";
import { explainClaudeDailyMax } from "@/lib/env";
import { loadApprovedVerbTables } from "@/lib/content/grammar-persist";
import { safeParseExercise, type ExerciseType } from "@/lib/content/schema";
import { knownWordCheck } from "@/lib/explain/known-words";
import { gradeAnswer } from "@/lib/game/grading";
import { assembleExplanation } from "@/lib/explain/assemble";
import {
  EXPLAIN_TIMEOUT_MS,
  explanationPrompt,
  selectExplanationWriter,
  withWrittenText,
  type ExplanationWriter,
} from "@/lib/explain/claude";
import { answerKey, gatherFacts } from "@/lib/explain/facts";
import type { Explanation, PatternFact } from "@/lib/explain/types";
import { RATE_LIMITS, explainClaudeAllKey, explainClaudeKey, explainKey, retryInMinutes } from "@/lib/rate-limit";
import { cardOf } from "./grammar";
import { TEST_KINDS } from "./lessons";
import { consume } from "./rate-limit-db";

export class ExplainError extends Error {
  constructor(
    readonly code: "not_found" | "rate_limited",
    message: string,
  ) {
    super(message);
    this.name = "ExplainError";
  }
}

/** A Legendary run still being played: its answers can't be explained until it is over. */
/**
 * Is this a Legendary run's answer that can't be explained yet? While any run of the same unit is live: the run
 * itself, or a newer one that replaced an abandoned run, since a new draw can repeat the exercise.
 */
async function legendaryStillLive(userId: string, attempt: { kind: string; unitId: string | null }) {
  if (attempt.kind !== "LEGENDARY") return false;
  const live = await db.lessonAttempt.count({
    where: { userId, kind: "LEGENDARY", unitId: attempt.unitId, status: "IN_PROGRESS" },
  });
  return live > 0;
}

/** Which graded answer to explain: the attempt, the exercise and the Check press's request id. */
export type ExplainRequest = { attemptId: string; exerciseId: string; requestId: string };

const sha256 = (text: string) => createHash("sha256").update(text).digest("hex");

/** Rejects if `p` has not settled within `ms`, so a hung writer can't hold the request. */
function within<T>(p: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout>;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`explanation writer timed out after ${ms} ms`)), ms);
  });
  return Promise.race([p, timeout]).finally(() => clearTimeout(timer));
}

/**
 * The explanation for one graded answer (see the module comment). `writer` defaults to the configured
 * one (Claude with a key, else none) and `dailyMax` to `EXPLAIN_CLAUDE_DAILY_MAX`; tests pass their own.
 */
export async function explainAnswer(
  userId: string,
  { attemptId, exerciseId, requestId }: ExplainRequest,
  {
    now = new Date(),
    writer = selectExplanationWriter(),
    dailyMax = explainClaudeDailyMax(),
  }: { now?: Date; writer?: ExplanationWriter | null; dailyMax?: number } = {},
): Promise<Explanation> {
  const limit = await consume(explainKey(userId), RATE_LIMITS.explain, now);
  if (!limit.allowed)
    throw new ExplainError(
      "rate_limited",
      `That's a lot of explanations. Try again in ${retryInMinutes(limit.retryAfterSeconds)}.`,
    );

  const row = await db.attemptAnswer.findFirst({
    where: { attemptId, exerciseId, requestId, attempt: { userId } },
    select: {
      answer: true,
      correct: true,
      attempt: { select: { kind: true, unitId: true } },
      exercise: {
        select: {
          type: true,
          payload: true,
          lesson: { select: { skill: { select: { unit: { select: { courseId: true } } } } } },
          patterns: {
            select: { pattern: { select: { slug: true, title: true, card: true } } },
            orderBy: [{ pattern: { order: "asc" } }, { pattern: { slug: "asc" } }],
          },
        },
      },
    },
  });
  const parsed = row && safeParseExercise(row.exercise.type as ExerciseType, row.exercise.payload);
  const hidden = row && (TEST_KINDS.has(row.attempt.kind) || (await legendaryStillLive(userId, row.attempt)));
  if (!row || !parsed || hidden) throw new ExplainError("not_found", "Answer this exercise first, then ask why.");

  const cards = row.exercise.patterns.flatMap(({ pattern }) => {
    const card = cardOf(pattern);
    return card ? [{ slug: pattern.slug, card }] : [];
  });
  const patterns: PatternFact[] = cards.map(({ slug, card }) => ({
    slug,
    title: card.title,
    rule: card.rule,
    examples: card.examples,
  }));
  const courseId = row.exercise.lesson.skill.unit.courseId;
  const [verbTables, words] = await Promise.all([
    loadApprovedVerbTables(db, courseId, undefined, { skipInvalid: true }),
    db.word.findMany({ where: { skill: { unit: { courseId } } }, select: { tagalog: true, english: true } }),
  ]);
  const glossary = words.map((w) => ({ tl: w.tagalog, en: w.english }));
  const grade = gradeAnswer(parsed, row.answer, {
    verbTables,
    patternMistakes: cards.flatMap(({ card }) => card.mistakes),
    isWord: knownWordCheck(glossary, verbTables),
  });
  const facts = gatherFacts(parsed, row.answer, grade, { verbTables, patterns, glossary });
  const draft = assembleExplanation(facts);
  // The exercise was edited since grading and the stored verdict no longer holds: say only that, so the
  // panel never contradicts the sheet ("wrong" above, "That's right" below).
  if (row.correct !== grade.correct) {
    return {
      ...draft,
      verdict: row.correct ? "correct" : "wrong",
      summary: `This exercise has changed since you answered, so there is nothing specific to say. Its answer is now: ${grade.correctAnswer}`,
      details: [],
    };
  }
  if (!writer) return draft;

  const where = { exerciseId_answerHash: { exerciseId, answerHash: sha256(answerKey(parsed, row.answer)) } };
  const factsHash = sha256(`${writer.model}\n${explanationPrompt(facts, draft)}`);
  const cached = await db.answerExplanation.findUnique({ where, select: { text: true, factsHash: true } });
  if (cached?.factsHash === factsHash) return withWrittenText(draft, cached.text);

  // Only fresh text costs quota, so only a cache miss spends the learner's Claude budget.
  // 0 switches fresh Claude texts off: answer with the rules without spending either bucket.
  if (dailyMax === 0) return draft;
  if (!(await consume(explainClaudeKey(userId), RATE_LIMITS.explainClaude, now)).allowed) return draft;
  const daily = { limit: dailyMax, windowSeconds: 24 * 3600 };
  if (!(await consume(explainClaudeAllKey, daily, now)).allowed) return draft;
  try {
    // The SDK has its own timeout; this one also bounds a writer that ignores it.
    const text = await within(writer.write(facts, draft), EXPLAIN_TIMEOUT_MS + 1_000);
    // The text can quote this learner's answer, so it is theirs: in their export, gone with their account.
    const data = { text, factsHash, model: writer.model, userId };
    await db.answerExplanation.upsert({ where, create: { ...where.exerciseId_answerHash, ...data }, update: data });
    return withWrittenText(draft, text);
  } catch (e) {
    console.error("explanation writer failed; using the rules", e);
    return draft;
  }
}
