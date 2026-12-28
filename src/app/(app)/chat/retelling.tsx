"use client";

import { useState, useTransition } from "react";
import { checkRetelling, type ListeningResult } from "@/app/actions/listening";
import { Button } from "@/components/ui";
import { RETELLING_CHAR_LIMIT, type ListeningScene } from "@/lib/chat/listening-scenes";
import { useTagalogDictation } from "@/lib/speech/dictation";
import { DictationControls } from "./dictation-controls";

export function Retelling({ scene }: { scene: ListeningScene }) {
  const [draft, setDraft] = useState("");
  const [result, setResult] = useState<ListeningResult | null>(null);
  const [pending, start] = useTransition();
  const dictation = useTagalogDictation();

  return (
    <form
      className="space-y-3 rounded-2xl border border-line bg-surface p-4"
      onSubmit={(event) => {
        event.preventDefault();
        if (draft.trim() && !pending && !dictation.listening) {
          dictation.clearStatus();
          start(async () => setResult(await checkRetelling(scene, draft)));
        }
      }}
    >
      <label className="block space-y-1 font-bold">
        <span>Your retelling in Tagalog</span>
        <textarea
          lang="tl"
          value={draft}
          onChange={(event) => {
            setDraft(event.target.value);
            setResult(null);
          }}
          maxLength={RETELLING_CHAR_LIMIT}
          disabled={pending || dictation.listening}
          rows={3}
          className="w-full rounded-2xl border-2 border-line px-4 py-3 outline-none focus:border-lagoon-bright"
        />
      </label>
      <div className="flex flex-wrap items-center gap-2">
        <Button type="submit" disabled={!draft.trim() || pending || dictation.listening}>
          {pending ? "Checking…" : "Compare retellings"}
        </Button>
        <DictationControls
          dictation={dictation}
          disabled={pending}
          label="Speak retelling"
          onTranscript={(text) => {
            setDraft((current) => `${current.trim()} ${text}`.trim().slice(0, RETELLING_CHAR_LIMIT));
            setResult(null);
          }}
        />
      </div>
      {result?.ok && (
        <section aria-live="polite" className="space-y-2 rounded-2xl bg-seaglass p-4">
          <h3 className="font-display text-lg">What happened</h3>
          <ul className="list-disc space-y-1 pl-5">
            {result.facts.map((fact) => (
              <li key={fact}>{fact}</li>
            ))}
          </ul>
          <p>
            <strong>Sample retelling</strong> <span lang="tl">“{result.example}”</span>
          </p>
        </section>
      )}
      {result && !result.ok && (
        <p role="alert" className="font-bold text-gumamela-fg">
          {result.message}
        </p>
      )}
    </form>
  );
}
