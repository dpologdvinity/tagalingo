import "server-only";
/**
 * The learner's vocabulary: every word whose introducing lesson they have finished (the shared rule
 * in `learned-words.ts`), each with a strength derived from their answers to exercises that test it.
 * Words have no answer history of their own, so `wordStates` joins small reads in memory: the learned
 * words, the approved exercises of finished lessons (`testedText` is matched against each word of the
 * same skill, from the word's lesson on) and the learner's first answer per exercise per attempt.
 * Used by the Words page and by the "Practise weak words" session.
 */
import { db } from "@/lib/db";
import { safeParseExercise } from "@/lib/content/schema";
import { loadApprovedVerbTables } from "@/lib/content/grammar-persist";
import { normalizeAnswer } from "@/lib/normalize";
import { learnedWordRows } from "./learned-words";
import {
  haystack,
  inHaystack,
  sortWords,
  testedText,
  wordStanding,
  type WordAnswer,
  type WordLabel,
} from "@/lib/game/words";

export type WordEntry = {
  id: string;
  tagalog: string;
  english: string;
  partOfSpeech: string;
  pic: string | null;
  skill: { slug: string; title: string; emoji: string };
  label: WordLabel;
  strength: number;
  attempts: number;
  /** When the learner first finished the lesson that introduces the word. */
  learnedAt: Date;
  /** Infinitive of the word's approved verb table (the form the verb sheet looks up), when it has one. */
  verbForm?: string;
};

/** A word plus the exercises that test it (server only: ids feed the practice builder, never the page). */
export type WordState = { word: WordEntry; exerciseIds: string[] };

/** Every learned word with its standing at `now`. Unsorted. */
export async function wordStates(userId: string, now: Date): Promise<WordState[]> {
  const { words, finished } = await learnedWordRows(db, userId);
  if (words.length === 0) return [];

  // Speaking exercises can be skipped without a microphone, so they say nothing about recall.
  const exercises = await db.exercise.findMany({
    where: { lessonId: { in: finished.map((f) => f.lessonId) }, status: "APPROVED", type: { not: "speak" } },
    select: { id: true, type: true, payload: true, lesson: { select: { skillId: true, order: true } } },
  });
  // First answer per exercise per attempt: a retry after a wrong answer is not new evidence.
  const answers = await db.attemptAnswer.findMany({
    where: {
      exerciseId: { in: exercises.map((e) => e.id) },
      // A Legendary run's answers are recall like any lesson's; tests (which never say right or wrong) aren't.
      attempt: { userId, kind: { in: ["LESSON", "PRACTICE", "LEGENDARY"] } },
    },
    select: { attemptId: true, exerciseId: true, correct: true, createdAt: true },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
  });
  const byExercise = new Map<string, WordAnswer[]>();
  const seen = new Set<string>();
  for (const a of answers) {
    const key = `${a.attemptId}:${a.exerciseId}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const list = byExercise.get(a.exerciseId) ?? [];
    list.push({ correct: a.correct, answeredAt: a.createdAt });
    byExercise.set(a.exerciseId, list);
  }

  // What each exercise tests, normalised once, grouped by skill.
  const bySkill = new Map<string, { id: string; lessonOrder: number; hay: string }[]>();
  for (const e of exercises) {
    const parsed = safeParseExercise(e.type, e.payload);
    if (!parsed) continue;
    const list = bySkill.get(e.lesson.skillId) ?? [];
    list.push({ id: e.id, lessonOrder: e.lesson.order, hay: haystack(testedText(parsed)) });
    bySkill.set(e.lesson.skillId, list);
  }

  return words.map((w) => {
    const needle = normalizeAnswer(w.tagalog);
    // An exercise of an earlier lesson cannot be testing a word the learner had not met yet.
    const tests = (bySkill.get(w.skillId) ?? []).filter(
      (e) => e.lessonOrder >= (w.lessonOrder ?? 0) && inHaystack(needle, e.hay),
    );
    const standing = wordStanding(
      tests.flatMap((e) => byExercise.get(e.id) ?? []),
      now,
    );
    const word: WordEntry = {
      id: w.id,
      tagalog: w.tagalog,
      english: w.english,
      partOfSpeech: w.partOfSpeech,
      pic: w.pic,
      skill: w.skill,
      ...standing,
      learnedAt: w.learnedAt,
    };
    return { word, exerciseIds: tests.map((e) => e.id) };
  });
}

/** The words for the page: no exercise ids, weakest first (the client re-sorts on request). */
export async function listWords(userId: string, now: Date): Promise<WordEntry[]> {
  const words = (await wordStates(userId, now)).map((s) => s.word);
  const verbs = words.some((w) => w.partOfSpeech === "verb") ? await infinitives() : new Map<string, string>();
  return sortWords(
    words.map((w) => {
      const verbForm = w.partOfSpeech === "verb" ? verbs.get(normalizeAnswer(w.tagalog)) : undefined;
      return verbForm ? { ...w, verbForm } : w;
    }),
    "weakest",
  );
}

/** Root -> infinitive of its first approved verb table (tables run in affix order), keyed by normalised root. */
async function infinitives(): Promise<Map<string, string>> {
  const course = await db.course.findFirst({ select: { id: true } });
  const tables = course ? await loadApprovedVerbTables(db, course.id, undefined, { skipInvalid: true }) : [];
  const out = new Map<string, string>();
  for (const t of tables) {
    const key = normalizeAnswer(t.root);
    const infinitive = t.forms.infinitive[0];
    if (infinitive && !out.has(key)) out.set(key, infinitive);
  }
  return out;
}

/** How many of the weakest words a weak-word session draws from. */
export const WEAK_WORD_COUNT = 8;

/** The weakest words that have at least one exercise to practise them with, weakest first. */
export async function weakestWords(userId: string, now: Date, n = WEAK_WORD_COUNT): Promise<WordState[]> {
  return (await wordStates(userId, now))
    .filter((s) => s.word.label === "weak" && s.exerciseIds.length > 0)
    .sort((a, b) => a.word.strength - b.word.strength || a.word.tagalog.localeCompare(b.word.tagalog, "tl"))
    .slice(0, n);
}
