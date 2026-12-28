"use client";
/**
 * Verb tables for browsing and lookup: `VerbTableView` lays one reviewed table out (grammar page,
 * skill page, the sheet), `VerbSheet` is the dialog a tapped word opens, and `TagalogText` renders a
 * line of Tagalog whose known verb forms are tappable. Lookup is progressive: the text shows as
 * plain words first. A batch request marks recognised words, and tapping one loads its table.
 */
import { useEffect, useId, useMemo, useRef, useState, type RefObject } from "react";
import { createPortal } from "react-dom";
import { knownVerbWordsAction, lookupWordAction } from "@/app/actions/grammar";
import { SpeakButton } from "@/components/speak-button";
import { Button } from "@/components/ui";
import type { VerbTableData } from "@/lib/grammar/analyse";
import { LOOKUP_MAX_WORDS, lookupFor, tokenize, wordKeys } from "@/lib/grammar/tokenize";
import { FORM_LABEL, VERB_FORMS, type VerbForm } from "@/lib/grammar/types";
import type { VerbLookup } from "@/server/grammar";

/** The words after the first are accepted variants: "nakapagluluto / nakakapagluto". */
function cellText(cell: string[]): string {
  return cell.join(" / ");
}

/**
 * One verb table, a row per form: the form's name (the Tagalog grammar term in a smaller second
 * line) beside the word with a speaker button, under a caption with the root and its English.
 * `highlight` picks out the cells a word matched. Forms run long ("magkakakain"), so the table is
 * two columns and never needs more room than a phone has; a table with a column per form did not
 * fit the narrow skill page, let alone 390px.
 */
export function VerbTableView({ table, highlight = [] }: { table: VerbTableData; highlight?: readonly VerbForm[] }) {
  return (
    <div className="overflow-hidden rounded-2xl border-2 border-line">
      <table className="w-full border-collapse text-left">
        <caption className="bg-mango-soft px-3 py-2 text-left sm:px-4">
          <span lang="tl" className="text-lg font-bold text-ink sm:text-xl">
            {table.root}
          </span>{" "}
          <span className="text-ink-soft">{table.en}</span>
        </caption>
        <tbody>
          {VERB_FORMS.map((form) => {
            const cell = table.forms[form] ?? [];
            return (
              <tr key={form} className="border-t-2 border-line">
                <th
                  scope="row"
                  className="w-2/5 bg-seaglass px-3 py-2 text-left text-sm font-bold text-ink-soft sm:px-4"
                >
                  {FORM_LABEL[form].en}
                  <span lang="tl" className="block text-xs font-normal">
                    {FORM_LABEL[form].tl}
                  </span>
                </th>
                <td className={`px-3 py-2 sm:px-4 ${highlight.includes(form) ? "bg-lagoon-soft" : ""}`}>
                  {cell.length ? (
                    <span className="flex items-center justify-between gap-2">
                      <span lang="tl" className="text-lg font-bold">
                        {cellText(cell)}
                      </span>
                      <SpeakButton text={cell[0]} size="sm" />
                    </span>
                  ) : (
                    <span className="text-ink-soft">
                      <span aria-hidden>—</span>
                      <span className="sr-only">none</span>
                    </span>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

/** "past", "infinitive": the first name of a form, without the "/ command" alternative. */
const formName = (form: VerbForm) => FORM_LABEL[form].en.split(" / ")[0];

/** A modal that explains one tapped word: its readings and the verb table(s) it belongs to. */
function VerbSheet({ word, onClose }: { word: string; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const [lookups, setLookups] = useState<VerbLookup[] | null>(null);
  useEffect(() => {
    const dialog = ref.current;
    if (dialog && !dialog.open) dialog.showModal();
  }, []);
  useEffect(() => {
    let current = true;
    lookupWordAction(word)
      .then((matches) => current && setLookups(matches))
      .catch(() => current && setLookups([]));
    return () => {
      current = false;
    };
  }, [word]);
  return (
    <dialog
      ref={ref}
      onClose={onClose}
      aria-labelledby={titleId}
      className="m-auto max-h-[90dvh] w-[min(98vw,40rem)] max-w-none overflow-y-auto rounded-3xl border-2 border-line p-2.5 backdrop:bg-ink/40 sm:p-6"
    >
      <div className="space-y-5">
        <h2 id={titleId} lang="tl" className="font-display text-3xl text-ink sm:text-4xl">
          {word}
        </h2>
        {lookups === null && <p role="status">Loading verb forms…</p>}
        {lookups?.length === 0 && <p role="status">The verb table is unavailable.</p>}
        {lookups?.map(({ table, analyses }) => (
          <section key={`${table.root}/${table.affix}`} className="space-y-2">
            <p className="text-lg text-ink-soft">
              <span lang="tl" className="font-bold text-ink">
                {table.root}
              </span>{" "}
              · {table.affix.replaceAll("_", " ")} · {table.en}
            </p>
            <p className="font-bold text-lagoon-fg">
              {analyses.map((a) => formName(a.form)).join(" and ")} of <span lang="tl">{table.root}</span>
            </p>
            <VerbTableView table={table} highlight={analyses.map((a) => a.form)} />
          </section>
        ))}
        <Button variant="secondary" onClick={() => ref.current?.close()} className="w-full sm:w-auto" autoFocus>
          Close
        </Button>
      </div>
    </dialog>
  );
}

/**
 * A button that opens the sheet for `lookup`, a form of the verb (its infinitive, for a word list that
 * shows the root). `label` is the accessible name, e.g. "Verb table for kain".
 */
export function VerbTableButton({ lookup, label }: { lookup: string; label: string }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button
        variant="ghost"
        aria-haspopup="dialog"
        aria-label={label}
        onClick={() => setOpen(true)}
        className="!px-2 !py-1 text-sm"
      >
        Verb table
      </Button>
      {open && createPortal(<VerbSheet word={lookup} onClose={() => setOpen(false)} />, document.body)}
    </>
  );
}

type KnownVerbWords = Readonly<Record<string, true>>;
const NO_KNOWN_WORDS: KnownVerbWords = {};

/** Batch lookup markers for a card or chat reply. On pages with many cards, wait until each is visible. */
export function useKnownVerbWords(keys: string[] | undefined, cardRef?: RefObject<HTMLElement | null>): KnownVerbWords {
  const [found, setFound] = useState<{ keys: string[]; words: KnownVerbWords }>();
  useEffect(() => {
    if (!keys?.length) return;
    let current = true;
    const load = () => {
      knownVerbWordsAction(keys.slice(0, LOOKUP_MAX_WORDS))
        .then((words) => current && setFound({ keys, words }))
        .catch(() => undefined);
    };
    const card = cardRef?.current;
    let observer: IntersectionObserver | undefined;
    if (card && typeof IntersectionObserver !== "undefined") {
      observer = new IntersectionObserver(([entry]) => {
        if (!current || !entry?.isIntersecting) return;
        observer?.disconnect();
        load();
      });
      observer.observe(card);
    } else {
      load();
    }
    return () => {
      current = false;
      observer?.disconnect();
    };
  }, [keys, cardRef]);
  return found && found.keys === keys ? found.words : NO_KNOWN_WORDS;
}

/**
 * Tagalog text with its known verb forms underlined and tappable. Punctuation and spacing come out
 * as written; words that are not in an approved verb table stay plain text.
 */
export function TagalogText({ text, knownWords }: { text: string; knownWords?: KnownVerbWords }) {
  const tokens = useMemo(() => tokenize(text), [text]);
  const keys = useMemo(() => wordKeys(tokens), [tokens]);
  const found = useKnownVerbWords(knownWords === undefined ? keys : undefined);
  const [open, setOpen] = useState<string | null>(null);

  return (
    <span>
      {tokens.map((token, i) => {
        const known = token.word && lookupFor(knownWords ?? found, token.text);
        return known ? (
          <button
            key={i}
            type="button"
            aria-label={`Look up ${token.text}`}
            aria-haspopup="dialog"
            onClick={() => setOpen(token.text)}
            className="underline decoration-dotted decoration-2 underline-offset-4 hover:text-lagoon-fg"
          >
            {token.text}
          </button>
        ) : (
          <span key={i}>{token.text}</span>
        );
      })}
      {/* A portal, because a <dialog> may not sit inside the <p> that holds the message. */}
      {open && createPortal(<VerbSheet key={open} word={open} onClose={() => setOpen(null)} />, document.body)}
    </span>
  );
}
