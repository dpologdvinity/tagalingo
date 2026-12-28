"use client";
/**
 * The searchable word list: filter by skill, search Tagalog or English, sort weakest first (the
 * default), A to Z or most recently learned. Rows are shown 50 at a time ("Show more"), which keeps
 * the DOM small for a learner with thousands of words while search and sort still cover them all.
 * Verbs with an approved table get a button that opens the shared verb-table sheet.
 */
import { useDeferredValue, useMemo, useState } from "react";
import { SpeakButton } from "@/components/speak-button";
import { VerbTableButton } from "@/components/verb-sheet";
import { normalizeAnswer } from "@/lib/normalize";
import { sortWords, type WordLabel, type WordSort } from "@/lib/game/words";

export type ListWord = {
  id: string;
  tagalog: string;
  english: string;
  partOfSpeech: string;
  pic: string | null;
  /** Index into the `skills` prop. */
  skill: number;
  label: WordLabel;
  strength: number;
  /** Epoch ms: Dates don't survive a server-to-client prop cleanly, and sorting only needs the number. */
  learnedAt: number;
  /** The verb's infinitive, which the verb sheet looks up; absent for words without a table. */
  verbForm?: string;
};

const PAGE = 50;

const LABEL_TEXT: Record<WordLabel, string> = { new: "New", weak: "Weak", good: "Good", strong: "Strong" };
/** Chip colours: every pair is a design-token fill with its matching text colour (4.5:1 or better). */
const LABEL_CLASS: Record<WordLabel, string> = {
  new: "bg-seaglass text-ink-soft",
  weak: "bg-gumamela-soft text-gumamela-fg",
  good: "bg-mango-soft text-mango-fg",
  strong: "bg-lagoon-soft text-lagoon-fg",
};

const SORTS: { value: WordSort; label: string }[] = [
  { value: "weakest", label: "Weakest first" },
  { value: "az", label: "A to Z" },
  { value: "recent", label: "Recently learned" },
];

export type ListSkill = { slug: string; title: string; emoji: string };

export function WordList({ words, skills }: { words: ListWord[]; skills: ListSkill[] }) {
  const [query, setQuery] = useState("");
  const [skill, setSkill] = useState("");
  const [sort, setSort] = useState<WordSort>("weakest");
  const [shown, setShown] = useState(PAGE);
  const deferred = useDeferredValue(query);
  const hasVerbs = useMemo(() => words.some((w) => w.verbForm), [words]);

  const rows = useMemo(() => {
    const q = normalizeAnswer(deferred);
    const matches = words.filter(
      (w) =>
        (skill === "" || w.skill === Number(skill)) &&
        (q === "" || normalizeAnswer(w.tagalog).includes(q) || normalizeAnswer(w.english).includes(q)),
    );
    return sortWords(
      matches.map((w) => ({ ...w, learnedAt: new Date(w.learnedAt) })),
      sort,
    );
  }, [words, deferred, skill, sort]);

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-3 sm:flex-row">
        <div className="flex-1">
          <label htmlFor="word-search" className="mb-1 block font-bold">
            Search
          </label>
          <input
            id="word-search"
            type="search"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setShown(PAGE);
            }}
            placeholder="Tagalog or English"
            className="w-full rounded-2xl border-2 border-line bg-surface px-4 py-3 text-base"
          />
        </div>
        <div>
          <label htmlFor="word-skill" className="mb-1 block font-bold">
            Skill
          </label>
          <select
            id="word-skill"
            value={skill}
            onChange={(e) => {
              setSkill(e.target.value);
              setShown(PAGE);
            }}
            className="w-full rounded-2xl border-2 border-line bg-surface px-4 py-3 text-base sm:w-auto"
          >
            <option value="">All skills</option>
            {skills.map((k, i) => (
              <option key={k.slug} value={i}>
                {k.emoji} {k.title}
              </option>
            ))}
          </select>
        </div>
      </div>

      <div role="group" aria-label="Sort words" className="flex flex-wrap gap-2">
        {SORTS.map((s) => (
          <button
            key={s.value}
            type="button"
            aria-pressed={sort === s.value}
            onClick={() => {
              setSort(s.value);
              setShown(PAGE);
            }}
            className={`rounded-2xl border-2 px-3 py-2 font-bold ${
              sort === s.value
                ? "border-lagoon-bright bg-lagoon-soft text-lagoon-fg"
                : "border-line bg-surface text-ink-soft hover:bg-seaglass"
            }`}
          >
            {s.label}
          </button>
        ))}
      </div>

      <p role="status" className="text-ink-soft">
        {rows.length === words.length ? "" : `${rows.length} ${rows.length === 1 ? "word matches" : "words match"}.`}
      </p>
      {hasVerbs && rows.length === words.length && <p className="text-ink-soft">Verbs have a table of their forms.</p>}

      {rows.length === 0 ? (
        <p className="rounded-3xl border-2 border-dashed border-line p-5 text-ink-soft">No words match.</p>
      ) : (
        <ul className="space-y-2" aria-label="Words">
          {rows.slice(0, shown).map((w) => (
            <li
              key={w.id}
              data-word={w.tagalog}
              className="flex items-center gap-3 rounded-2xl border-2 border-line bg-surface px-3 py-2.5"
            >
              <SpeakButton text={w.tagalog} size="sm" label={`Play: ${w.tagalog}`} />
              {w.pic && (
                <span aria-hidden className="text-2xl">
                  {w.pic}
                </span>
              )}
              <div className="min-w-0 flex-1">
                <p lang="tl" className="text-lg font-bold">
                  {w.tagalog}
                </p>
                <p className="text-ink-soft">
                  {w.english} · {w.partOfSpeech}
                </p>
              </div>
              {w.verbForm && <VerbTableButton lookup={w.verbForm} label={`Verb table for ${w.tagalog}`} />}
              <span className={`shrink-0 rounded-full px-3 py-1 text-sm font-bold ${LABEL_CLASS[w.label]}`}>
                <span className="sr-only">Strength: </span>
                {LABEL_TEXT[w.label]}
              </span>
            </li>
          ))}
        </ul>
      )}

      {rows.length > shown && (
        <button
          type="button"
          onClick={() => setShown((n) => n + PAGE)}
          className="w-full rounded-2xl border-2 border-line bg-surface px-5 py-3 font-bold shadow-press hover:bg-seaglass"
        >
          Show more ({rows.length - shown} left)
        </button>
      )}
    </div>
  );
}
