"use client";
/**
 * The four story questions. Each reports its current answer through `onChange` (null = not ready to check),
 * in the shape `gradeStoryAnswer` reads; the player owns checking and feedback. Options and tiles reuse the
 * lesson player's components (`Options`, `WordBank`), so keys 1-4 pick an option here too.
 */
import { useId, useState } from "react";
import type { ClientStoryStep } from "@/lib/content/story-client-view";
import { Instruction, Options, WordBank } from "@/components/player/exercises";
import { SpeakerChip, type Speaker } from "./story-line";

type Question = Exclude<ClientStoryStep, { type: "line" }>;
type Of<T extends Question["type"]> = Extract<Question, { type: T }>;
type Props<T extends Question["type"]> = {
  question: Of<T>;
  speakers: readonly Speaker[];
  disabled: boolean;
  onChange: (answer: unknown | null) => void;
  /** Speaker match only: the quotes the last check found matched wrongly. */
  wrongQuotes?: readonly string[];
};

const speakerOf = (speakers: readonly Speaker[], id: string | null) => speakers.find((s) => s.id === id) ?? null;

function Meaning({ question, disabled, onChange }: Props<"meaning">) {
  const [selected, setSelected] = useState<number | null>(null);
  return (
    <div className="space-y-4">
      <Instruction>{question.prompt}</Instruction>
      <Options
        options={question.options}
        selected={selected}
        disabled={disabled}
        onSelect={(i) => {
          setSelected(i);
          onChange({ choice: question.options[i] });
        }}
      />
    </div>
  );
}

function MissingWord({ question, speakers, disabled, onChange }: Props<"missing_word">) {
  const [selected, setSelected] = useState<number | null>(null);
  const speaker = speakerOf(speakers, question.speaker);
  return (
    <div className="space-y-4">
      <Instruction>Choose the missing word</Instruction>
      <div>
        {speaker && <SpeakerChip speaker={speaker} />}
        <p lang="tl" className="mt-1 text-2xl font-bold leading-relaxed">
          {question.before}
          <span
            className={`mx-1 inline-block min-w-20 border-b-4 px-2 text-center ${selected !== null ? "border-lagoon-bright text-lagoon-fg" : "border-line"}`}
          >
            {selected !== null ? (
              question.options[selected]
            ) : (
              <>
                <span aria-hidden className="text-transparent">
                  ____
                </span>
                <span className="sr-only">blank</span>
              </>
            )}
          </span>
          {question.after}
        </p>
      </div>
      <Options
        options={question.options}
        selected={selected}
        disabled={disabled}
        lang="tl"
        onSelect={(i) => {
          setSelected(i);
          onChange({ choice: question.options[i] });
        }}
      />
    </div>
  );
}

function Order({ question, speakers, disabled, onChange }: Props<"order">) {
  const speaker = speakerOf(speakers, question.speaker);
  return (
    <div className="space-y-2">
      {speaker && (
        <p className="text-ink-soft">
          <SpeakerChip speaker={speaker} /> says:
        </p>
      )}
      <WordBank
        exercise={{
          id: `order-${question.en}`,
          type: "word_bank",
          prompt: question.en,
          promptLang: "en",
          tiles: question.tiles,
        }}
        disabled={disabled}
        onChange={onChange}
      />
    </div>
  );
}

function MatchSpeakers({ question, speakers, disabled, onChange, wrongQuotes = [] }: Props<"match_speakers">) {
  const [picked, setPicked] = useState<Record<string, string>>({});
  const name = useId();
  const pick = (quote: string, speaker: string) => {
    const next = { ...picked, [quote]: speaker };
    setPicked(next);
    const complete = question.quotes.every((q) => next[q]);
    onChange(complete ? { matches: question.quotes.map((q) => ({ quote: q, speaker: next[q] })) } : null);
  };
  return (
    <div className="space-y-4">
      <Instruction>Who said it?</Instruction>
      <ul className="space-y-3">
        {question.quotes.map((quote, qi) => {
          const wrong = wrongQuotes.includes(quote);
          return (
            <li key={quote}>
              <fieldset
                className={`rounded-2xl border-2 p-3 ${wrong ? "border-gumamela bg-gumamela-soft" : "border-line bg-surface"}`}
                aria-describedby={wrong ? `${name}-${qi}-wrong` : undefined}
              >
                <legend lang="tl" className="px-1 text-lg font-bold">
                  “{quote}”
                </legend>
                {wrong && (
                  <p id={`${name}-${qi}-wrong`} className="font-bold text-gumamela-fg">
                    Not this speaker. Try another.
                  </p>
                )}
                <div className="mt-1 flex flex-wrap gap-2">
                  {speakers.map((s) => (
                    <label
                      key={s.id}
                      className={`flex cursor-pointer items-center gap-2 rounded-xl border-2 px-3 py-2 font-bold has-[:checked]:border-lagoon-bright has-[:checked]:bg-lagoon-soft has-[:checked]:text-lagoon-fg has-[:focus-visible]:outline has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-lagoon-bright ${disabled ? "opacity-50" : ""} border-line`}
                    >
                      <input
                        type="radio"
                        name={`${name}-${qi}`}
                        value={s.id}
                        checked={picked[quote] === s.id}
                        disabled={disabled}
                        onChange={() => pick(quote, s.id)}
                        className="h-4 w-4 accent-lagoon-bright"
                      />
                      {s.name}
                    </label>
                  ))}
                </div>
              </fieldset>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/** The question for a step. Remount it (a new `key`) to clear its answer. */
export function StoryQuestionView(props: Omit<Props<Question["type"]>, "question"> & { question: Question }) {
  const { question } = props;
  switch (question.type) {
    case "meaning":
      return <Meaning {...props} question={question} />;
    case "missing_word":
      return <MissingWord {...props} question={question} />;
    case "order":
      return <Order {...props} question={question} />;
    case "match_speakers":
      return <MatchSpeakers {...props} question={question} />;
  }
}
