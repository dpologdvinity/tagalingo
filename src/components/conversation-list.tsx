"use client";

import { useEffect, useRef, useState } from "react";
import { SpeakButton } from "@/components/speak-button";
import { Button } from "@/components/ui";
import { speakTagalog } from "@/lib/speech/client";

type Conversation = {
  title?: string;
  lines: readonly (readonly [speaker: string, tagalog: string, english: string])[];
};

type Playback = { conversation: number } & (
  { status: "playing"; slow: boolean } | { status: "finished" | "unavailable" | "stopped" }
);

const playbackSpeeds = [
  { label: "Play conversation", variant: "primary", slow: false },
  { label: "Play slowly", variant: "secondary", slow: true },
] as const;

const playbackMessage = {
  playing: "Playing conversation…",
  finished: "Playback finished.",
  unavailable: "Tagalog audio is unavailable. You can still read the transcript.",
  stopped: "Playback stopped.",
};

export function ConversationList({
  dialogues,
  heading: Heading = "h3",
}: {
  dialogues: readonly Conversation[];
  heading?: "h2" | "h3";
}) {
  const [playback, setPlayback] = useState<Playback | null>(null);
  const active = useRef<AbortController | null>(null);

  useEffect(() => () => active.current?.abort(), []);

  async function play(conversation: number, slow: boolean) {
    active.current?.abort();
    const controller = new AbortController();
    active.current = controller;
    setPlayback({ conversation, status: "playing", slow });
    for (const [, text] of dialogues[conversation].lines) {
      const result = await speakTagalog(text, { slow, waitForEnd: controller.signal });
      if (controller.signal.aborted) return;
      if (result === "unavailable") {
        active.current = null;
        setPlayback({ conversation, status: "unavailable" });
        return;
      }
    }
    active.current = null;
    setPlayback({ conversation, status: "finished" });
  }

  function stop(conversation: number) {
    active.current?.abort();
    active.current = null;
    setPlayback({ conversation, status: "stopped" });
  }

  return (
    <div className="space-y-4">
      {dialogues.map((dialogue, index) => {
        const current = playback?.conversation === index ? playback : null;
        const playing = current?.status === "playing";
        const title = dialogue.title ?? `Conversation ${index + 1}`;
        return (
          <article key={index} aria-label={title} className="space-y-3 rounded-2xl border border-line p-4">
            <Heading className="font-display text-lg">{title}</Heading>
            <div className="flex flex-wrap gap-2">
              {playbackSpeeds.map(({ label, variant, slow }) => {
                const canStop = playing && current.slow === slow;
                return (
                  <Button
                    key={label}
                    variant={variant}
                    disabled={playing && !canStop}
                    onClick={() => (canStop ? stop(index) : void play(index, slow))}
                  >
                    {canStop ? "Stop playback" : label}
                  </Button>
                );
              })}
            </div>
            {current && (
              <p role="status" className="text-sm text-ink-soft">
                {playbackMessage[current.status]}
              </p>
            )}
            <details>
              <summary className="cursor-pointer font-bold text-lagoon-fg">Transcript and translation</summary>
              <ol className="mt-3 space-y-2">
                {dialogue.lines.map(([speaker, tl, en], line) => (
                  <li key={line} className={`flex items-end gap-2 ${speaker === "B" ? "flex-row-reverse" : ""}`}>
                    <span
                      className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-sm font-bold text-white ${speaker === "A" ? "bg-mango-deep" : "bg-lagoon"}`}
                    >
                      <span className="sr-only">Speaker </span>
                      {speaker}
                    </span>
                    <div
                      className={`max-w-[85%] rounded-3xl border-2 px-4 py-2 ${speaker === "A" ? "rounded-bl-md border-mango/50 bg-mango-soft" : "rounded-br-md border-line bg-surface"}`}
                    >
                      <p lang="tl" className="flex items-center gap-2 font-bold">
                        {tl} {playback?.status !== "playing" && <SpeakButton text={tl} size="sm" />}
                      </p>
                      <p className="text-sm text-ink-soft">{en}</p>
                    </div>
                  </li>
                ))}
              </ol>
            </details>
          </article>
        );
      })}
    </div>
  );
}
