/**
 * Verb-form analysis for "Explain my answer": when the learner's word and the answer's word are forms
 * of the same root in the course's reviewed verb tables, say how they differ (the affix, the aspect,
 * or both), or that the learner wrote the bare root.
 *
 * Readings come from `analyse`, so only reviewed (approved) table cells are ever named. A word can
 * read several ways (kumain is the infinitive and the past of kain/-um-); readings are grouped per
 * verb and affix, and when the two words share an aspect the contrast keeps just the shared one.
 */
import { analyse, type VerbTableData } from "@/lib/grammar/analyse";
import { FORM_LABEL, VERB_FORMS, type Affix, type VerbForm } from "@/lib/grammar/types";
import { normalizeAnswer } from "@/lib/normalize";

/** A word's reading in one table: the affix, the forms (cells) it fills there, and the cell's main spelling. */
export type FormReading = { affix: Affix; forms: VerbForm[]; canonical: string };

/** A reading with the verb it belongs to. */
export type VerbReading = FormReading & { root: string; en: string };

/** How the learner's word (`given`, null for the bare root) differs from the answer's (`expected`). */
export type VerbContrast = {
  root: string;
  en: string;
  given: FormReading | null;
  expected: FormReading;
  differs: ("affix" | "aspect")[] | ["root"];
};

/** How grammars write each affix: infixes between hyphens, prefixes before one, suffixes after. */
const AFFIX_LABELS: Record<Affix, string> = {
  um: "-um-",
  mag: "mag-",
  ma: "ma-",
  mang: "mang-",
  maka: "maka-",
  makapag: "makapag-",
  magpa: "magpa-",
  maki: "maki-",
  in: "-in",
  i: "i-",
  an: "-an",
  ipag: "ipag-",
  ipang: "ipang-",
  pa_in: "pa-…-in",
  ma_obj: "ma- (object focus)",
};

export const affixLabel = (affix: Affix): string => AFFIX_LABELS[affix];

/** Form names joined in table order: "infinitive / command and past". */
export const formNames = (forms: readonly VerbForm[]): string =>
  VERB_FORMS.filter((f) => forms.includes(f))
    .map((f) => FORM_LABEL[f].en)
    .join(" and ");

/** Every reading of `word`, grouped per verb and affix, in table order. */
export function readingsOf(word: string, tables: readonly VerbTableData[]): VerbReading[] {
  const groups: VerbReading[] = [];
  for (const a of analyse(word, tables)) {
    const group = groups.find((g) => g.root === a.root && g.affix === a.affix);
    if (group) group.forms.push(a.form);
    else groups.push({ root: a.root, en: a.en, affix: a.affix, forms: [a.form], canonical: a.canonical });
  }
  return groups;
}

const reading = ({ affix, forms, canonical }: FormReading): FormReading => ({ affix, forms: [...forms], canonical });

/**
 * The contrast between the learner's `given` word and the answer's `expected` word, or null when they
 * are not two different forms of one root (unrelated verbs, the same word, spelling variants of one
 * cell, or words missing from the tables). Of several readings, the pair with the fewest differences wins.
 */
export function contrastVerbs(given: string, expected: string, tables: readonly VerbTableData[]): VerbContrast | null {
  const g = normalizeAnswer(given);
  if (g === "" || g === normalizeAnswer(expected)) return null;
  const targets = readingsOf(expected, tables);
  const bare = targets.find((t) => normalizeAnswer(t.root) === g);
  if (bare) return { root: bare.root, en: bare.en, given: null, expected: reading(bare), differs: ["root"] };

  let best: VerbContrast | null = null;
  for (const mine of readingsOf(given, tables)) {
    for (const target of targets.filter((t) => t.root === mine.root)) {
      const shared = mine.forms.filter((f) => target.forms.includes(f));
      const differs: ("affix" | "aspect")[] = [];
      if (mine.affix !== target.affix) differs.push("affix");
      if (shared.length === 0) differs.push("aspect");
      // Another spelling of the same cell is not a different form.
      if (differs.length === 0) return null;
      if (best && best.differs.length <= differs.length) continue;
      const trim = (r: FormReading) => (shared.length ? { ...reading(r), forms: shared } : reading(r));
      best = { root: target.root, en: target.en, given: trim(mine), expected: trim(target), differs };
    }
  }
  return best;
}

/** One sentence naming the difference, e.g. "kumakain is the present form of kain (eat, -um-); ...". */
export function describeContrast(c: VerbContrast): string {
  const { root, en, given, expected } = c;
  const target = `${formNames(expected.forms)} with ${affixLabel(expected.affix)}: ${expected.canonical}`;
  if (!given) return `${root} is the bare root; the answer needs the ${target}.`;
  if (c.differs.length === 2)
    return `${given.canonical} is the ${formNames(given.forms)} of ${root} with ${affixLabel(given.affix)}; the answer needs the ${target}.`;
  if (c.differs[0] === "affix")
    return `${given.canonical} is the ${formNames(given.forms)} of ${root} with ${affixLabel(given.affix)}; the answer uses ${affixLabel(expected.affix)}: ${expected.canonical}.`;
  return `${given.canonical} is the ${formNames(given.forms)} form of ${root} (${en}, ${affixLabel(given.affix)}); the answer needs the ${formNames(expected.forms)}, ${expected.canonical}.`;
}

/** One sentence naming what a correct verb form is, e.g. "kumain is the past form of kain (eat, -um-)." */
export function describeReading(r: VerbReading): string {
  return `${r.canonical} is the ${formNames(r.forms)} form of ${r.root} (${r.en}, ${affixLabel(r.affix)}).`;
}
