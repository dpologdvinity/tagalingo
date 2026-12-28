"use client";

import { useState } from "react";
import { SpeakButton } from "@/components/speak-button";
import { Tala } from "@/components/tala";
import { TagalogText } from "@/components/verb-sheet";
import type { ChatReply } from "@/lib/chat/tutor";

export function TalaBubble({ reply }: { reply: ChatReply }) {
  const [shown, setShown] = useState(false);
  return (
    <div className="flex items-end gap-2">
      <Tala size={36} />
      <div className="max-w-[85%] rounded-3xl rounded-bl-md border-2 border-line bg-surface px-4 py-3">
        <p lang="tl" className="flex flex-wrap items-center gap-2 text-lg font-bold">
          <TagalogText text={reply.text} /> <SpeakButton text={reply.text} size="sm" />
        </p>
        {shown ? (
          <p className="text-ink-soft">{reply.translation}</p>
        ) : (
          <button type="button" onClick={() => setShown(true)} className="text-sm font-bold text-lagoon-fg underline">
            Show translation
          </button>
        )}
      </div>
    </div>
  );
}
