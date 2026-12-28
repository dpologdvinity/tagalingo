/**
 * The one read behind "words learned": a word is learned once the lesson that introduces it
 * (`Word.lessonOrder`) is finished (rule in `learnedWords`, `@/lib/game/words`). Takes the Prisma
 * client as an argument and does not import `server-only`, like `achievement-stats.ts`, so the
 * Words page and the Wordsmith achievement (which the seed also runs) count the same words.
 */
import type { Prisma, PrismaClient } from "@/generated/prisma/client";
import { learnedWords } from "@/lib/game/words";

type Client = Prisma.TransactionClient | PrismaClient;

export type LearnedWord = {
  id: string;
  skillId: string;
  lessonOrder: number | null;
  tagalog: string;
  english: string;
  partOfSpeech: string;
  pic: string | null;
  skill: { slug: string; title: string; emoji: string };
  learnedAt: Date;
};

export type FinishedLesson = { lessonId: string; skillId: string; order: number; firstCompletedAt: Date };

/** The learner's played lessons (placement-unlocked ones teach nothing) and the words those lessons introduce, in no particular order. */
export async function learnedWordRows(
  client: Client,
  userId: string,
): Promise<{ words: LearnedWord[]; finished: FinishedLesson[] }> {
  const progress = await client.lessonProgress.findMany({
    where: { userId, source: "PLAYED" },
    select: { lessonId: true, firstCompletedAt: true, lesson: { select: { skillId: true, order: true } } },
  });
  const finished = progress.map((p) => ({
    lessonId: p.lessonId,
    skillId: p.lesson.skillId,
    order: p.lesson.order,
    firstCompletedAt: p.firstCompletedAt,
  }));
  if (finished.length === 0) return { words: [], finished };
  const words = await client.word.findMany({
    where: { skillId: { in: [...new Set(finished.map((f) => f.skillId))] }, lessonOrder: { not: null } },
    select: {
      id: true,
      skillId: true,
      lessonOrder: true,
      tagalog: true,
      english: true,
      partOfSpeech: true,
      pic: true,
      skill: { select: { slug: true, title: true, emoji: true } },
    },
  });
  return { words: learnedWords(words, finished), finished };
}
