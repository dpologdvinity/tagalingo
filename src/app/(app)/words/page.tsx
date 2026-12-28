/**
 * Words: every word from the skills the learner has started, with how well they know each one.
 * The list, search and sort are one client component over a single server read (`listWords`);
 * "Practise weak words" starts a session over the words marked weak.
 */
import type { Metadata } from "next";
import { Button, ButtonLink } from "@/components/ui";
import { listWords } from "@/server/words";
import { requireUser } from "@/server/session";
import { WordList, type ListWord } from "./word-list";

export const metadata: Metadata = { title: "Words" };

export default async function WordsPage() {
  const user = await requireUser();
  const words = await listWords(user.id, new Date());
  const weak = words.filter((w) => w.label === "weak").length;
  // Skills go once, rows carry an index: a long list repeats nothing per row.
  const skills = [...new Map(words.map((w) => [w.skill.slug, w.skill])).values()];
  const rows: ListWord[] = words.map((w) => ({
    id: w.id,
    tagalog: w.tagalog,
    english: w.english,
    partOfSpeech: w.partOfSpeech,
    pic: w.pic,
    skill: skills.findIndex((k) => k.slug === w.skill.slug),
    label: w.label,
    strength: w.strength,
    learnedAt: w.learnedAt.getTime(),
    ...(w.verbForm ? { verbForm: w.verbForm } : {}),
  }));

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-4xl">Words</h1>
        <p className="mt-1 text-lg text-ink-soft" data-testid="words-count">
          {words.length} {words.length === 1 ? "word" : "words"} learned
          {weak > 0 && ` · ${weak} to practise`}
        </p>
      </div>

      {words.length === 0 ? (
        <p className="rounded-3xl border-2 border-dashed border-line p-5 text-ink-soft">
          Finish a lesson and its words appear here, with how well you know each one.
        </p>
      ) : (
        <>
          <div className="space-y-2">
            {weak > 0 ? (
              <ButtonLink href="/practice?weak=words">Practise weak words</ButtonLink>
            ) : (
              <>
                <Button disabled aria-describedby="weak-help">
                  Practise weak words
                </Button>
                <p id="weak-help" className="text-ink-soft">
                  Nothing is weak right now. Words you get wrong show up here to practise.
                </p>
              </>
            )}
          </div>
          <WordList words={rows} skills={skills} />
        </>
      )}
    </div>
  );
}
