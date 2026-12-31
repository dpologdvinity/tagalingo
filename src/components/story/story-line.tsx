"use client";
/**
 * One line of a story as it shows in the transcript: the speaker's name chip (or narration), the Tagalog with
 * every glossed word tappable, a Listen button (the app's TTS path, `SpeakButton`) and a "Show translation"
 * toggle. A tapped word opens its gloss under the line; the glosses came with the story, so nothing is fetched.
 */
import { useId, useMemo, useState } from "react";
import { SpeakButton } from "@/components/speak-button";
import { avatarColor } from "@/lib/color";
import { lookupFor, tokenize } from "@/lib/grammar/tokenize";

/** A story's speaker, with the hue of their name chip. */
export type Speaker = { id: string; name: string; hue: number };

/** Hues far apart on the wheel (blue, rose, orange, green, violet), so a story's speakers never look alike. */
const SPEAKER_HUES = [205, 340, 25, 150, 270];

/** Give each of a story's speakers, in the story's order, a hue of their own. */
export const withHues = (speakers: readonly { id: string; name: string }[]): Speaker[] =>
  speakers.map((s, i) => ({ ...s, hue: SPEAKER_HUES[i % SPEAKER_HUES.length] }));

/** A speaker's name on their colour, darkened by `avatarColor` until white text passes AA. */
export function SpeakerChip({ speaker }: { speaker: Speaker }) {
  return (
    <span
      className="inline-block rounded-full px-3 py-0.5 text-sm font-bold text-white"
      style={{ background: avatarColor(speaker.hue) }}
    >
      {speaker.name}
    </span>
  );
}

/** Tagalog text whose glossed words are buttons; tapping one shows (or hides) its meaning below. */
function GlossedText({ text, glosses }: { text: string; glosses: Readonly<Record<string, string>> }) {
  const tokens = useMemo(() => tokenize(text), [text]);
  const [open, setOpen] = useState<number | null>(null);
  const panel = useId();
  const gloss = open === null ? undefined : lookupFor(glosses, tokens[open].text);
  return (
    <>
      <p lang="tl" className="text-xl font-bold leading-relaxed sm:text-2xl">
        {tokens.map((token, i) =>
          token.word && lookupFor(glosses, token.text) ? (
            <button
              key={i}
              type="button"
              aria-expanded={open === i}
              aria-controls={panel}
              onClick={() => setOpen(open === i ? null : i)}
              className={`rounded underline decoration-dotted decoration-2 underline-offset-4 hover:text-lagoon-fg ${open === i ? "bg-lagoon-soft text-lagoon-fg" : ""}`}
            >
              {token.text}
            </button>
          ) : (
            <span key={i}>{token.text}</span>
          ),
        )}
      </p>
      <p id={panel} hidden={gloss === undefined} className="mt-1 rounded-xl bg-seaglass px-3 py-1.5">
        {open !== null && gloss !== undefined && (
          <>
            <span lang="tl" className="font-bold">
              {tokens[open].text}
            </span>
            : {gloss}
          </>
        )}
      </p>
    </>
  );
}

export function StoryLine({
  speaker,
  tl,
  en,
  glosses,
}: {
  speaker: Speaker | null;
  tl: string;
  en: string;
  glosses: Readonly<Record<string, string>>;
}) {
  const [shown, setShown] = useState(false);
  const translation = useId();
  return (
    <div className={speaker ? "" : "border-l-4 border-line pl-3"}>
      {speaker ? <SpeakerChip speaker={speaker} /> : <span className="text-sm font-bold text-ink-soft">Narrator</span>}
      <div className="mt-1">
        <GlossedText text={tl} glosses={glosses} />
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <SpeakButton text={tl} size="sm" label={`Listen: ${tl}`} />
        <button
          type="button"
          aria-expanded={shown}
          aria-controls={translation}
          onClick={() => setShown(!shown)}
          className="rounded-xl px-2 py-1 text-sm font-bold text-lagoon-fg hover:bg-lagoon-soft"
        >
          {shown ? "Hide translation" : "Show translation"}
        </button>
      </div>
      <p id={translation} lang="en" hidden={!shown} className="mt-1 text-ink-soft">
        {en}
      </p>
    </div>
  );
}
