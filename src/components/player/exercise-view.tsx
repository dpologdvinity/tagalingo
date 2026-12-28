"use client";
/**
 * Renders the one exercise on screen, whatever its type. Shared by the lesson player and the test
 * player so both draw (and stay in step with) every exercise type. The parent owns the answer: this
 * only reports changes.
 */
import type { ClientExercise } from "@/lib/content/client-view";
import type { VerbForm } from "@/lib/grammar/types";
import {
  Dialogue,
  FillBlank,
  ListenSelect,
  MatchPairs,
  SelectTranslation,
  Speak,
  TypeTranslation,
  WordBank,
} from "./exercises";
import { Conjugate, FindRoot, Paradigm, Transform } from "./grammar-exercises";

export function ExerciseView({
  exercise,
  locked,
  onChange,
  onMatchSolved,
  onSubmit,
  wrongCells = null,
}: {
  exercise: ClientExercise;
  /** Inputs are disabled while an answer is being checked or its feedback is showing. */
  locked: boolean;
  onChange: (answer: unknown) => void;
  /** Match pairs has no Check button: it reports once every pair is matched. */
  onMatchSolved: () => void;
  /** Speaking submits itself (record, or skip when there is no microphone). */
  onSubmit: (answer: unknown) => void;
  /** Paradigm only: the hidden cells filled wrongly, once feedback shows. */
  wrongCells?: VerbForm[] | null;
}) {
  const current = exercise;
  return (
    <>
      {current.type === "select_translation" && (
        <SelectTranslation exercise={current} disabled={locked} onChange={onChange} />
      )}
      {current.type === "fill_blank" && <FillBlank exercise={current} disabled={locked} onChange={onChange} />}
      {current.type === "word_bank" && <WordBank exercise={current} disabled={locked} onChange={onChange} />}
      {current.type === "type_translation" && (
        <TypeTranslation exercise={current} disabled={locked} onChange={onChange} />
      )}
      {current.type === "match_pairs" && <MatchPairs exercise={current} disabled={locked} onSolved={onMatchSolved} />}
      {current.type === "listen_select" && <ListenSelect exercise={current} disabled={locked} onChange={onChange} />}
      {current.type === "speak" && (
        <Speak exercise={current} disabled={locked} onChange={onChange} onSubmit={onSubmit} />
      )}
      {current.type === "dialogue" && <Dialogue exercise={current} disabled={locked} onChange={onChange} />}
      {current.type === "conjugate" && <Conjugate exercise={current} disabled={locked} onChange={onChange} />}
      {current.type === "find_root" && <FindRoot exercise={current} disabled={locked} onChange={onChange} />}
      {current.type === "transform" && <Transform exercise={current} disabled={locked} onChange={onChange} />}
      {current.type === "paradigm" && (
        <Paradigm exercise={current} disabled={locked} onChange={onChange} wrongCells={wrongCells} />
      )}
    </>
  );
}
