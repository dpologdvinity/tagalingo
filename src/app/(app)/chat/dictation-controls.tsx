"use client";

import { Button } from "@/components/ui";
import type { useTagalogDictation } from "@/lib/speech/dictation";

export function DictationControls({
  dictation,
  disabled,
  label,
  onTranscript,
}: {
  dictation: ReturnType<typeof useTagalogDictation>;
  disabled?: boolean;
  label: string;
  onTranscript: (text: string) => void;
}) {
  if (!dictation.available) return null;
  return (
    <>
      <Button
        type="button"
        variant="secondary"
        disabled={disabled}
        onClick={() => (dictation.listening ? dictation.stop() : void dictation.record(onTranscript))}
      >
        {dictation.listening ? "Stop recording" : label}
      </Button>
      <span role="status" className="text-sm text-ink-soft">
        {dictation.status}
      </span>
    </>
  );
}
