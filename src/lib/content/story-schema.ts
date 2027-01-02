/**
 * Story file schema: `content/<lang>/stories/<slug>.json`, validated by `parseStory`.
 *
 * A story is a short Tagalog dialogue read line by line, with comprehension questions along the way. A file
 * holds metadata (slug, unit, position in the unit, titles, review note) and the versioned content (`payload`:
 * the speakers and the steps). `content:load` stores each distinct payload as a `StoryVersion` row, so only
 * `payload` goes through `parseStoryPayload` at runtime, the way exercise payloads go through `parseExercise`.
 *
 * Steps, in reading order:
 *   line            a line of the story: narration (no speaker) or a speaker's words, with its English
 *   meaning         a multiple-choice question about what happened; `answer` is one of `options` (English)
 *   missing_word    a line shown with one word blanked; `blank` is that word, also listed in `options`
 *   order           a line shown as its English plus shuffled tiles to put in order; `alternates` are other
 *                   correct orders, `distractors` extra tiles
 *   match_speakers  the final question: say who said each quote; every quote is a line its speaker says
 *
 * The text of a missing-word or order line is withheld until its question is answered, so no plain line or quote
 * may repeat it.
 *
 * `missing_word` and `order` are lines too (they appear in the transcript once answered), so "lines" counts
 * line, missing_word and order steps, and "questions" counts every step but plain lines. Every story has
 * `STORY_LIMITS.lines` lines and `STORY_LIMITS.questions` questions.
 */
import { z } from "zod";
import { tokenize } from "@/lib/grammar/tokenize";
import { normalizeAnswer } from "@/lib/normalize";

/** How long a story is: lines read and questions asked, inclusive bounds. */
export const STORY_LIMITS = { lines: { min: 8, max: 14 }, questions: { min: 4, max: 6 } } as const;

const text = z.string().trim().min(1);
const slug = z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, "must be lowercase words joined by hyphens");
const speakerRef = z.string().trim().min(1).optional();

/** Options are compared the way answers are, so "Gutom" and "gutom" count as the same option. */
const distinct = (values: string[]) => new Set(values.map(normalizeAnswer)).size === values.length;
const options = z.array(text).min(2).max(4).refine(distinct, { message: "options must be different from each other" });

/** The normalised word tokens of a Tagalog line. */
export const lineWords = (tl: string): string[] =>
  tokenize(tl)
    .filter((t) => t.word)
    .map((t) => normalizeAnswer(t.text));

const line = z.object({ type: z.literal("line"), speaker: speakerRef, tl: text, en: text });

const meaning = z
  .object({ type: z.literal("meaning"), prompt: text, options, answer: text })
  .refine((q) => q.options.includes(q.answer), { message: "answer must be one of the options", path: ["answer"] });

const missingWord = z
  .object({ type: z.literal("missing_word"), speaker: speakerRef, tl: text, en: text, blank: text, options })
  .refine((q) => q.options.includes(q.blank), { message: "blank must be one of the options", path: ["blank"] })
  .refine(
    (q) => {
      const words = tokenize(q.tl).filter((t) => t.word);
      const same = words.filter((t) => normalizeAnswer(t.text) === normalizeAnswer(q.blank));
      return same.length === 1 && same[0].text === q.blank;
    },
    { message: "blank must appear exactly once in the line, as a whole word written the same way", path: ["blank"] },
  );

const order = z
  .object({
    type: z.literal("order"),
    speaker: speakerRef,
    tl: text,
    en: text,
    /** Other correct orders of the same words, written out as sentences. */
    alternates: z.array(text).optional(),
    distractors: z.array(text).max(3).optional(),
  })
  .refine((q) => lineWords(q.tl).length >= 2, { message: "an order question needs at least two words", path: ["tl"] });

const matchSpeakers = z.object({
  type: z.literal("match_speakers"),
  quotes: z
    .array(z.object({ speaker: text, tl: text }))
    .min(2)
    .max(5)
    .refine((qs) => distinct(qs.map((q) => q.tl)), { message: "quotes must be different from each other" })
    .refine((qs) => new Set(qs.map((q) => q.speaker)).size >= 2, { message: "quotes need at least two speakers" }),
});

const step = z.discriminatedUnion("type", [line, meaning, missingWord, order, matchSpeakers]);

/** Steps whose text is a line of the story (and is shown in the transcript once answered). */
const SPOKEN = new Set(["line", "missing_word", "order"]);

/** The versioned content of a story: what a `StoryVersion` row stores. */
const payloadSchema = z
  .object({
    speakers: z
      .array(z.object({ id: slug, name: text }))
      .min(2)
      .refine((s) => new Set(s.map((x) => x.id)).size === s.length, { message: "speaker ids must be unique" }),
    steps: z.array(step).min(1),
  })
  .superRefine((p, ctx) => {
    const ids = new Set(p.speakers.map((s) => s.id));
    p.steps.forEach((s, i) => {
      const refs =
        s.type === "match_speakers" ? s.quotes.map((q) => q.speaker) : s.type === "meaning" ? [] : [s.speaker];
      for (const ref of refs)
        if (ref !== undefined && !ids.has(ref))
          ctx.addIssue({ code: "custom", message: `speaker "${ref}" is not listed in speakers`, path: ["steps", i] });
    });

    const matches = p.steps.flatMap((s, i) => (s.type === "match_speakers" ? [i] : []));
    if (matches.length !== 1 || matches[0] !== p.steps.length - 1) {
      ctx.addIssue({
        code: "custom",
        message: "a story ends with exactly one match_speakers question",
        path: ["steps"],
      });
    }
    const said = (speaker: string, tl: string) =>
      p.steps.some((s) => SPOKEN.has(s.type) && "speaker" in s && s.speaker === speaker && "tl" in s && s.tl === tl);
    for (const i of matches) {
      const match = p.steps[i] as z.infer<typeof matchSpeakers>;
      for (const q of match.quotes)
        if (!said(q.speaker, q.tl))
          ctx.addIssue({ code: "custom", message: `"${q.tl}" is not a line ${q.speaker} says`, path: ["steps", i] });
    }

    // A missing-word or order line stays on the server until it is answered, so no text the client gets at the
    // start (a plain line or a speaker-match quote) may repeat it, even with different punctuation or case.
    const hidden = new Set(
      p.steps.flatMap((s) => (s.type === "missing_word" || s.type === "order" ? [normalizeAnswer(s.tl)] : [])),
    );
    p.steps.forEach((s, i) => {
      const shown = s.type === "line" ? [s.tl] : s.type === "match_speakers" ? s.quotes.map((q) => q.tl) : [];
      for (const tl of shown)
        if (hidden.has(normalizeAnswer(tl)))
          ctx.addIssue({
            code: "custom",
            message: `"${tl}" is hidden until its question, so it can't be shown here`,
            path: ["steps", i],
          });
    });

    const { lines, questions } = storyCounts(p);
    if (lines < STORY_LIMITS.lines.min || lines > STORY_LIMITS.lines.max)
      ctx.addIssue({
        code: "custom",
        message: `a story has ${STORY_LIMITS.lines.min} to ${STORY_LIMITS.lines.max} lines (this one has ${lines})`,
        path: ["steps"],
      });
    if (questions < STORY_LIMITS.questions.min || questions > STORY_LIMITS.questions.max)
      ctx.addIssue({
        code: "custom",
        message: `a story has ${STORY_LIMITS.questions.min} to ${STORY_LIMITS.questions.max} questions (this one has ${questions})`,
        path: ["steps"],
      });
  });

export type StoryPayload = z.infer<typeof payloadSchema>;
export type StoryStep = StoryPayload["steps"][number];
export type StoryQuestion = Exclude<StoryStep, { type: "line" }>;
export type StoryQuestionType = StoryQuestion["type"];

/** One story file. */
const fileSchema = z.object({
  slug,
  /** The unit slug in course.yaml; the story unlocks with the unit's first lesson. */
  unit: slug,
  /** 1-based position among the unit's stories. */
  order: z.number().int().positive(),
  /** The Tagalog title (vocabulary-checked like the lines) and its English. */
  title: text,
  titleEn: text,
  reviewNote: text,
  speakers: z.unknown(),
  steps: z.unknown(),
});

export type StoryFile = Omit<z.infer<typeof fileSchema>, "speakers" | "steps"> & { payload: StoryPayload };

export class StoryValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "StoryValidationError";
  }
}

const summarise = (error: z.ZodError) =>
  error.issues.map((i) => `${i.path.join(".") || "story"}: ${i.message}`).join("; ");

/** Validate an untrusted `{ speakers, steps }` payload, throwing a readable error on failure. */
export function parseStoryPayload(payload: unknown): StoryPayload {
  const result = payloadSchema.safeParse(payload);
  if (!result.success) throw new StoryValidationError(`Invalid story — ${summarise(result.error)}`);
  return result.data;
}

/** Like `parseStoryPayload` but returns null instead of throwing (never serve a corrupt stored story). */
export function safeParseStoryPayload(payload: unknown): StoryPayload | null {
  const result = payloadSchema.safeParse(payload);
  return result.success ? result.data : null;
}

/** Validate a whole story file and split it into metadata and the versioned payload. */
export function parseStory(raw: unknown): StoryFile {
  const file = fileSchema.safeParse(raw);
  if (!file.success) throw new StoryValidationError(`Invalid story file — ${summarise(file.error)}`);
  const { speakers, steps, ...meta } = file.data;
  return { ...meta, payload: parseStoryPayload({ speakers, steps }) };
}

/** Lines read (line, missing_word and order steps) and questions asked (every step but a plain line). */
export function storyCounts(payload: Pick<StoryPayload, "steps">): { lines: number; questions: number } {
  return {
    lines: payload.steps.filter((s) => SPOKEN.has(s.type)).length,
    questions: payload.steps.filter((s) => s.type !== "line").length,
  };
}
