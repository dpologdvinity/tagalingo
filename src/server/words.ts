import "server-only";
/**
 * The learner's vocabulary: every course word from a skill they have started (finished at least one
 * lesson of), each with a strength derived from their answers to exercises that mention it. Words
 * have no answer history of their own, so `listWords` joins three small reads in memory: the words,
 * the approved exercises of finished lessons (payload text is matched against each word of the same
 * skill) and the learner's first answer per exercise per attempt. Three queries however many words
 * there are. Used by the Words page and by the "Practise weak words" session.
 */
import { db } from "@/lib/db";
import {
  exerciseMentions,
  payloadStrings,
  sortWords,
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
  skillSlug: string;
  skillTitle: string;
  skillEmoji: string;
  label: WordLabel;
  strength: number;
  attempts: number;
  /** When the learner first finished a lesson of the word's skill. */
  learnedAt: Date;
};

/** A word plus the exercises that test it (server only: ids feed the practice builder, never the page). */
export type WordState = { word: WordEntry; exerciseIds: string[] };

/** Every word of the learner's started skills with its standing at `now`. Unsorted. */
export async function wordStates(userId: string, now: Date): Promise<WordState[]> {
  const finished = await db.lessonProgress.findMany({
    where: { userId },
    select: { lessonId: true, firstCompletedAt: true, lesson: { select: { skillId: true } } },
  });
  if (finished.length === 0) return [];
  const learnedAt = new Map<string, Date>();
  for (const f of finished) {
    const prior = learnedAt.get(f.lesson.skillId);
    if (!prior || f.firstCompletedAt < prior) learnedAt.set(f.lesson.skillId, f.firstCompletedAt);
  }

  const [words, exercises] = await Promise.all([
    db.word.findMany({
      where: { skillId: { in: [...learnedAt.keys()] } },
      select: {
        id: true,
        skillId: true,
        tagalog: true,
        english: true,
        partOfSpeech: true,
        pic: true,
        skill: { select: { slug: true, title: true, emoji: true } },
      },
    }),
    // Speaking exercises can be skipped without a microphone, so they say nothing about recall.
    db.exercise.findMany({
      where: { lessonId: { in: finished.map((f) => f.lessonId) }, status: "APPROVED", type: { not: "speak" } },
      select: { id: true, payload: true, lesson: { select: { skillId: true } } },
    }),
  ]);

  // First answer per exercise per attempt: a retry after a wrong answer is not new evidence.
  const answers = await db.attemptAnswer.findMany({
    where: { exerciseId: { in: exercises.map((e) => e.id) }, attempt: { userId } },
    select: { attemptId: true, exerciseId: true, correct: true, createdAt: true },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
  });
  const byExercise = new Map<string, WordAnswer[]>();
  const seen = new Set<string>();
  for (const a of answers) {
    const key = `${a.attemptId}:${a.exerciseId}`;
    if (seen.has(key)) continue;
    seen.add(key);
    byExercise.set(a.exerciseId, [
      ...(byExercise.get(a.exerciseId) ?? []),
      { correct: a.correct, answeredAt: a.createdAt },
    ]);
  }

  const bySkill = new Map<string, { id: string; strings: string[] }[]>();
  for (const e of exercises) {
    const list = bySkill.get(e.lesson.skillId) ?? [];
    list.push({ id: e.id, strings: payloadStrings(e.payload) });
    bySkill.set(e.lesson.skillId, list);
  }

  return words.map((w) => {
    const tests = (bySkill.get(w.skillId) ?? []).filter((e) => exerciseMentions(w.tagalog, e.strings));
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
      skillSlug: w.skill.slug,
      skillTitle: w.skill.title,
      skillEmoji: w.skill.emoji,
      ...standing,
      learnedAt: learnedAt.get(w.skillId) ?? now,
    };
    return { word, exerciseIds: tests.map((e) => e.id) };
  });
}

/** The words for the page: no exercise ids, weakest first (the client re-sorts on request). */
export async function listWords(userId: string, now: Date): Promise<WordEntry[]> {
  return sortWords(
    (await wordStates(userId, now)).map((s) => s.word),
    "weakest",
  );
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
