import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { loadCourseFile, lessonRequest } from "../course";
import { lintExercise, parseExercise, type ExerciseType } from "../schema";
import { StubGenerator } from "./stub";
import { ClaudeGenerator, type MessagesClient } from "./claude";
import { selectGenerator } from "./index";
import { buildGrammarDrills, checkDrill, MAX_GRAMMAR_DRILLS } from "./grammar-drills";
import type { TaggedExercise } from "./types";
import type { VerbTableData } from "@/lib/grammar/analyse";
import { conjugate, type VerbEntry } from "@/lib/grammar/morphology";
import type { CoursePattern, Frame } from "../grammar-schema";
import { loadApprovedVerbs } from "@/lib/grammar/verbs-file";

const course = loadCourseFile(path.join(process.cwd(), "content/tagalog/course.yaml"));
/** Every lesson of the shipped course as the generators see it, grammar patterns included (if it has any). */
const realRequests = course.units.flatMap((u) =>
  u.skills.flatMap((s) => s.lessons.map((_, i) => lessonRequest(course, s, i))),
);

/** The request with the grammar the lesson teaches or uses taken away: the vocabulary lesson on its own. */
const withoutGrammar = (req: (typeof realRequests)[number]) => ({
  ...req,
  grammar: { ...req.grammar, teaches: [], uses: [] },
});

// The vocabulary tests below hold whatever grammar the course ships, because they stop at the vocabulary
// recipe; the grammar drills of the real lessons are checked on their own ("grammar drills in the real course").
const allRequests = realRequests.map(withoutGrammar);

describe("StubGenerator", () => {
  const stub = new StubGenerator();

  it("produces a valid, mixed lesson of 8–14 exercises for every lesson in the course", async () => {
    for (const req of allRequests) {
      const { exercises } = await stub.generate(req);
      expect(exercises.length, req.lesson.title).toBeGreaterThanOrEqual(8);
      expect(exercises.length, req.lesson.title).toBeLessThanOrEqual(14);
      for (const ex of exercises) expect(() => parseExercise(ex.type, ex.payload)).not.toThrow();
      expect(new Set(exercises.map((e) => e.type)).size, req.lesson.title).toBeGreaterThanOrEqual(4);
    }
  });

  it("adds listening and speaking practice to every lesson", async () => {
    for (const req of allRequests) {
      const types = new Set((await stub.generate(req)).exercises.map((e) => e.type));
      expect(types.has("listen_select"), req.lesson.title).toBe(true);
      expect(types.has("speak"), req.lesson.title).toBe(true);
    }
  });

  it("turns each lesson's dialogue into a pick-the-reply exercise with the authored wrong replies", async () => {
    for (const req of allRequests) {
      for (const d of req.dialogues) {
        const ex = (await stub.generate(req)).exercises.find((e) => e.type === "dialogue");
        expect(ex, req.lesson.title).toBeDefined();
        if (ex?.type !== "dialogue") continue;
        const reply = d.lines[d.lines.length - 1];
        expect(ex.payload.options[ex.payload.answerIndex]).toBe(reply[1]);
        expect([...ex.payload.options].sort()).toEqual([reply[1], ...d.wrong].sort());
        expect(ex.payload.lines).toHaveLength(d.lines.length - 1);
      }
    }
  });

  it("never uses the same word as the target of two recognition exercises in a lesson", async () => {
    for (const req of allRequests) {
      const targets: string[] = [];
      for (const ex of (await stub.generate(req)).exercises) {
        if (ex.type === "listen_select") targets.push(ex.payload.audio);
        if (ex.type === "select_translation" && !ex.payload.prompt.includes(" ")) targets.push(ex.payload.prompt);
      }
      expect(new Set(targets).size, `${req.lesson.title}: ${targets.join(", ")}`).toBe(targets.length);
    }
  });

  it("is deterministic for the same lesson", async () => {
    const a = await stub.generate(allRequests[0]);
    const b = await stub.generate(allRequests[0]);
    expect(a).toEqual(b);
  });

  it("never puts the answer among multiple-choice distractors twice and keeps lint clean", async () => {
    for (const req of allRequests) {
      const { exercises } = await stub.generate(req);
      for (const ex of exercises) {
        const warnings = lintExercise(ex).filter((w) => !w.startsWith("Only two options"));
        expect(warnings, `${req.lesson.title}: ${JSON.stringify(ex)}`).toEqual([]);
      }
    }
  });

  it("lowercases sentence-initial word-bank tiles so capitals don't give away the answer", async () => {
    for (const req of allRequests) {
      const { exercises } = await stub.generate(req);
      for (const ex of exercises) {
        if (ex.type !== "word_bank") continue;
        // Proper nouns: "I"-forms, capitalised headwords (Pilipino, Lunes) and words written
        // capitalised mid-sentence somewhere in the skill (Ana, Lola, Cebu).
        const midSentence = (x: string) =>
          x
            .split(/\s+/)
            .slice(1)
            .map((y) => y.replace(/[^\p{L}'-]/gu, ""));
        const isProper = (t: string) =>
          /^I('|$)/.test(t) ||
          req.allWords.some(
            (w) => w.tl === t || [w.ex[0], w.ex[1], ...w.exAccept].some((x) => midSentence(x).includes(t)),
          );
        for (const t of [...ex.payload.answer, ...ex.payload.distractors]) {
          if (t[0] !== t[0].toLowerCase()) expect(isProper(t), `${t} in ${JSON.stringify(ex.payload)}`).toBe(true);
        }
      }
    }
  });

  it("prefers fill-in-the-blank distractors with a different part of speech", async () => {
    const req = allRequests[0]; // pagbati mixes phrases, particles and adjectives
    const { exercises } = await stub.generate(req);
    const posOf = new Map(req.allWords.map((w) => [w.tl.toLowerCase(), w.pos]));
    for (const ex of exercises) {
      if (ex.type !== "fill_blank") continue;
      const answerPos = posOf.get(ex.payload.options[ex.payload.answerIndex].toLowerCase());
      ex.payload.options.forEach((o, i) => {
        if (i !== ex.payload.answerIndex) expect(posOf.get(o.toLowerCase())).not.toBe(answerPos);
      });
    }
  });

  it("includes at least one fill-in-the-blank in every lesson, even single-POS skills", async () => {
    for (const req of allRequests) {
      const { exercises } = await stub.generate(req);
      expect(
        exercises.some((e) => e.type === "fill_blank"),
        `${req.skill.slug} ${req.lesson.title}`,
      ).toBe(true);
    }
  });

  it("never repeats an exercise or reuses an example sentence within a lesson", async () => {
    for (const req of allRequests) {
      const { exercises } = await stub.generate(req);
      const keys = exercises.map((e) => JSON.stringify(e));
      expect(new Set(keys).size, req.lesson.title).toBe(keys.length);
      const sentences = req.allWords.map((w) => w.ex);
      const used = new Map<number, number>();
      for (const e of exercises) {
        const text = JSON.stringify(e.payload).toLowerCase();
        sentences.forEach(([tl, en], i) => {
          const tiles = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}' ]/gu, "");
          if (e.type === "match_pairs") return;
          const hits =
            text.includes(JSON.stringify(tl.toLowerCase())) ||
            text.includes(JSON.stringify(en.toLowerCase())) ||
            (e.type === "word_bank" &&
              (tiles(e.payload.answer.join(" ")) === tiles(tl) || tiles(e.payload.answer.join(" ")) === tiles(en)));
          if (hits) used.set(i, (used.get(i) ?? 0) + 1);
        });
      }
      for (const [i, n] of used) expect(n, `${req.lesson.title}: "${sentences[i][0]}" used ${n}×`).toBe(1);
    }
  });

  it("only capitalises fill-in-the-blank options when the blank starts the sentence", async () => {
    for (const req of allRequests) {
      const { exercises } = await stub.generate(req);
      for (const ex of exercises) {
        if (ex.type !== "fill_blank" || ex.payload.sentence.startsWith("___")) continue;
        const answer = ex.payload.options[ex.payload.answerIndex];
        ex.payload.options.forEach((o, i) => {
          if (i === ex.payload.answerIndex) return;
          // Allowed: capitalised headwords (Lunes) and words used as names elsewhere ("si Kuya").
          const usedAsName = req.allWords.some(
            (w) => w.tl === o || w.ex.some((sentence) => new RegExp(`\\s${o}\\b`, "u").test(sentence)),
          );
          if (!usedAsName) expect(o[0], `${ex.payload.sentence} (${answer})`).toBe(o[0].toLowerCase());
          expect(o).not.toBe("kuya"); // regression: should read "Kuya" after "si"
        });
      }
    }
  });

  it("does not reuse the same distractor tile across word banks in a lesson", async () => {
    for (const req of allRequests) {
      const { exercises } = await stub.generate(req);
      const seen = new Set<string>();
      for (const ex of exercises) {
        if (ex.type !== "word_bank") continue;
        for (const t of ex.payload.distractors) {
          expect(seen.has(t.toLowerCase()), `${req.lesson.title}: tile "${t}" reused`).toBe(false);
          seen.add(t.toLowerCase());
        }
      }
    }
  });
});

describe("grammar drills", () => {
  const stub = new StubGenerator();

  const kainEntry: VerbEntry = { root: "kain", en: "to eat", affixes: ["um"], glottal: false, stem: null, forms: {} };
  const kain: VerbTableData = { root: "kain", affix: "um", en: "to eat", forms: conjugate(kainEntry, "um") };

  const frame = (sentence: string, form: Frame[3]): Frame => [sentence, "English.", "um", form];
  const umAspect: CoursePattern = {
    id: "um-aspect",
    title: "Aspect with -um-",
    rule: "Rule.",
    table: undefined,
    examples: [
      ["Kumain siya ng isda.", "She ate fish."],
      ["Kakain siya ng isda.", "She will eat fish."],
    ],
    notes: [],
    mistakes: [],
    requires: [],
    drills: {
      frames: [frame("___ ako ng isda.", "completed"), frame("___ siya ng isda.", "incompleted")],
      transforms: [["Kumain ako ng isda.", "I ate fish.", "Change to the future.", ["Kakain ako ng isda."]]],
      choices: [
        [
          "___ siya ng isda kahapon.",
          "She ate fish yesterday.",
          ["kumain", "kakain", "kumakain"],
          0,
          [null, "Kakain is the future; kahapon means yesterday.", "Kumakain is ongoing."],
        ],
      ],
    },
  };

  /** A lesson that teaches `teaches` (and revisits `uses`), built on the first lesson of the shipped course. */
  const lessonWith = (teaches: CoursePattern[], uses: CoursePattern[] = []) => ({
    ...allRequests[0],
    grammar: {
      teaches,
      uses,
      verbs: [kainEntry],
      knownWords: ["isda", "kahapon"],
    },
  });
  const rand = () => 0.5;

  it("adds tagged grammar drills to lessons that teach a pattern", async () => {
    const { exercises, rejected } = await stub.generate(lessonWith([umAspect]), [kain]);
    expect(rejected).toEqual([]);
    const conjugations = exercises.filter((e) => e.type === "conjugate");
    expect(conjugations.length).toBeGreaterThanOrEqual(1);
    for (const e of conjugations) {
      if (e.type !== "conjugate") continue;
      expect(e.patterns).toEqual(["um-aspect"]);
      expect(e.payload.answers).toEqual(kain.forms[e.payload.form]);
    }
    const types = new Set(exercises.filter((e) => e.patterns.length).map((e) => e.type));
    expect([...types].sort()).toEqual(["conjugate", "fill_blank", "paradigm", "transform"]);
    // Vocabulary drills come first: recognition before the grammar block, production after.
    expect(exercises.slice(0, 4).every((e) => e.patterns.length === 0)).toBe(true);
  });

  it("explains each wrong option of the grammar fill-in-the-blank", async () => {
    const { exercises } = await stub.generate(lessonWith([umAspect]), [kain]);
    const fill = exercises.find((e) => e.type === "fill_blank" && e.patterns.length);
    if (fill?.type !== "fill_blank") throw new Error("no grammar fill_blank");
    expect(fill.payload.why).toHaveLength(fill.payload.options.length);
    expect(fill.payload.options[fill.payload.answerIndex]).toBe("kumain");
    expect(fill.payload.why?.[fill.payload.answerIndex]).toBeNull();
  });

  it("builds transform tiles with other forms of the same verb as distractors", async () => {
    const { exercises } = await stub.generate(lessonWith([umAspect]), [kain]);
    const t = exercises.find((e) => e.type === "transform");
    if (t?.type !== "transform") throw new Error("no transform");
    expect(t.payload.mode).toBe("build");
    expect(t.payload.answers).toEqual([["kakain", "ako", "ng", "isda"]]);
    // Every other form of kain/um, each tile once; the accepted answer's own tile is excluded.
    expect(t.payload.distractors).toEqual(["kumain", "kumakain", "kakakain"]);
    expect(t.payload.distractors).not.toContain("kakain");
  });

  it("hides two distinct cells of the paradigm and keeps the tiles unambiguous", async () => {
    const { exercises } = await stub.generate(lessonWith([umAspect]), [kain]);
    const p = exercises.find((e) => e.type === "paradigm");
    if (p?.type !== "paradigm") throw new Error("no paradigm");
    const hidden = p.payload.cells.filter((c) => c.hidden);
    expect(hidden).toHaveLength(2);
    expect(new Set(hidden.map((c) => c.value)).size).toBe(2);
    expect(p.payload.cells.map((c) => c.form)).not.toContain("recent");
    for (const c of p.payload.cells) expect(c.value).toBe(kain.forms[c.form]![0]);
  });

  it("asks find-the-root questions for a roots pattern", async () => {
    const roots: CoursePattern = {
      ...umAspect,
      id: "find-the-root",
      drills: { frames: [], transforms: [], choices: [] },
    };
    const luto: VerbTableData = {
      root: "luto",
      affix: "um",
      en: "to cook",
      forms: conjugate({ ...kainEntry, root: "luto", glottal: true }, "um"),
    };
    const req = lessonWith([roots]);
    req.grammar.verbs.push({ ...kainEntry, root: "luto", glottal: true });
    const { exercises } = await stub.generate(req, [kain, luto]);
    const q = exercises.find((e) => e.type === "find_root");
    if (q?.type !== "find_root") throw new Error("no find_root");
    expect(q.patterns).toEqual(["find-the-root"]);
    expect(q.payload.mode).toBe("choice");
    expect(q.payload.options).toContain(q.payload.root);
    expect(kain.forms.incompleted.concat(luto.forms.incompleted)).toContain(q.payload.word);
    expect(q.payload.hint).not.toContain(q.payload.root);
  });

  it("asks for the root of a verb the lesson itself teaches, not just the first approved table", async () => {
    const roots: CoursePattern = { ...umAspect, id: "roots", drills: { frames: [], transforms: [], choices: [] } };
    const lutoEntry: VerbEntry = { ...kainEntry, root: "luto", glottal: true };
    const luto: VerbTableData = { root: "luto", affix: "um", en: "to cook", forms: conjugate(lutoEntry, "um") };
    const base = lessonWith([roots]);
    const lutoWord = {
      tl: "luluto",
      en: "will cook",
      accept: [],
      pos: "verb" as const,
      ex: ["Luluto ako.", "I will cook."] as [string, string],
      exAccept: [],
    };
    const req = { ...base, words: [lutoWord], grammar: { ...base.grammar, verbs: [kainEntry, lutoEntry] } };
    // kain's table comes first, but only luto is a word of this lesson.
    const { exercises } = await stub.generate(req, [kain, luto]);
    const q = exercises.find((e) => e.type === "find_root");
    if (q?.type !== "find_root") throw new Error("no find_root");
    expect(q.payload.root).toBe("luto");
  });

  it("skips drills that need forms no approved table covers yet, rejecting nothing", async () => {
    // No table is approved: conjugate and paradigm are not built, and the choice and transform
    // (whose words are the unapproved forms kumain, kakain...) wait for review instead of failing.
    const { exercises, rejected } = await stub.generate(lessonWith([umAspect]), []);
    expect(rejected).toEqual([]);
    expect(exercises.filter((e) => e.patterns.length)).toEqual([]);
  });

  it("still rejects a drill with a word that is unknown for another reason when tables are missing", async () => {
    const pattern: CoursePattern = {
      ...umAspect,
      drills: {
        ...umAspect.drills,
        choices: [["___ siya ng bulaklak.", "She ate a flower.", ["kumain", "kakain"], 0, [null, "Future."]]],
      },
    };
    const { rejected } = await stub.generate(lessonWith([pattern]), []);
    expect(rejected).toHaveLength(1);
    expect(rejected[0].reason).toMatch(/unknown word "bulaklak"/);
  });

  it("does not use tables of verbs the lesson has not been taught", async () => {
    const req = lessonWith([umAspect]);
    req.grammar.verbs = [];
    const drills = buildGrammarDrills(req, [kain], rand);
    expect(drills.drills.some((d) => d.type === "conjugate" || d.type === "paradigm")).toBe(false);
  });

  it("rejects a conjugate drill whose answer is not in an approved table", () => {
    const req = lessonWith([umAspect]);
    const { drills } = buildGrammarDrills(req, [kain], rand);
    const good = drills.find((d) => d.type === "conjugate")!;
    expect(checkDrill(good, req, [kain])).toBeNull();
    // The same drill checked against a table that spells the form differently.
    const corrupted: VerbTableData = {
      ...kain,
      forms: { ...kain.forms, completed: ["kinain"], incompleted: ["kinakain"] },
    };
    expect(checkDrill(good, req, [corrupted])).toMatch(/approved verb table/);
    expect(checkDrill(good, req, [])).toMatch(/approved verb table/);
  });

  it("rejects a find_root drill whose word is not a form of the root", () => {
    const req = lessonWith([umAspect]);
    const bad: TaggedExercise = {
      type: "find_root",
      payload: { word: "kumain", mode: "choice", options: ["kain", "basa"], root: "basa", hint: "Remove the affix." },
      patterns: ["um-aspect"],
    };
    expect(checkDrill(bad, req, [kain])).toMatch(/approved verb table/);
  });

  it("rejects a drill that is tagged with a pattern the lesson does not teach or use", () => {
    const req = lessonWith([umAspect]);
    const { drills } = buildGrammarDrills(req, [kain], rand);
    expect(checkDrill({ ...drills[0], patterns: ["mag-aspect"] }, req, [kain])).toMatch(/mag-aspect/);
    expect(checkDrill({ ...drills[0], patterns: [] }, req, [kain])).not.toBeNull();
  });

  it("rejects drills using unknown words, without blocking the others", async () => {
    const pattern: CoursePattern = {
      ...umAspect,
      drills: { ...umAspect.drills, frames: [frame("___ ako ng bulaklak.", "completed"), ...umAspect.drills.frames] },
    };
    const { exercises, rejected } = await stub.generate(lessonWith([pattern]), [kain]);
    expect(rejected).toHaveLength(1);
    expect(rejected[0].reason).toMatch(/unknown word "bulaklak"/);
    expect(exercises.filter((e) => e.type === "conjugate")).toHaveLength(2);
    expect(JSON.stringify(exercises)).not.toContain("bulaklak");
    expect(exercises.filter((e) => e.patterns.length === 0).length).toBeGreaterThanOrEqual(8);
  });

  it("rejects a find_root hint or transform instruction that gives the answer away", () => {
    const req = lessonWith([umAspect]);
    const hinted: TaggedExercise = {
      type: "find_root",
      payload: { word: "kumain", mode: "type", root: "kain", hint: "The root is kain." },
      patterns: ["um-aspect"],
    };
    expect(checkDrill(hinted, req, [kain])).toMatch(/hint/);
    const transform: TaggedExercise = {
      type: "transform",
      payload: {
        source: "Kumain ako ng isda.",
        sourceEn: "I ate fish.",
        instruction: "Write Kakain ako ng isda.",
        mode: "type",
        answers: [["Kakain", "ako", "ng", "isda"]],
        distractors: [],
      },
      patterns: ["um-aspect"],
    };
    expect(checkDrill(transform, req, [kain])).toMatch(/instruction/);
    // An inflected answer word from the approved table is a give-away too, even inside other words.
    const forms: TaggedExercise = {
      ...transform,
      payload: { ...transform.payload, instruction: "Change to the future: Kakain!" },
    };
    expect(checkDrill(forms, req, [kain])).toMatch(/instruction/);
    const fine: TaggedExercise = {
      ...transform,
      payload: { ...transform.payload, instruction: "Change to the future." },
    };
    expect(checkDrill(fine, req, [kain])).toBeNull();
  });

  it(`never adds more than ${MAX_GRAMMAR_DRILLS} grammar drills, sharing them between patterns`, async () => {
    const many: CoursePattern = {
      ...umAspect,
      drills: {
        ...umAspect.drills,
        frames: (["completed", "incompleted", "contemplated", "recent", "infinitive"] as const).map((f) =>
          frame("___ ako ng isda.", f),
        ),
      },
    };
    const other: CoursePattern = { ...many, id: "um-again" };
    const { exercises } = await stub.generate(lessonWith([many, other]), [kain]);
    const tagged = exercises.filter((e) => e.patterns.length);
    expect(tagged).toHaveLength(MAX_GRAMMAR_DRILLS);
    expect(new Set(tagged.flatMap((e) => e.patterns))).toEqual(new Set(["um-aspect", "um-again"]));
  });

  describe("reaching three drills for a taught pattern", () => {
    /** A pattern with no verb frames: its drills are only the authored choices and transforms. */
    const choice = (n: number): CoursePattern["drills"]["choices"][number] => [
      `Siya ang ___ ${n}.`,
      "English.",
      ["ako", "siya", "kami"],
      1,
      ["Ako is I.", null, "Kami is we."],
    ];
    const transform = (n: number): CoursePattern["drills"]["transforms"][number] => [
      `Ako ang ${n}.`,
      "English.",
      "Change the subject.",
      [`Siya ang ${n}.`],
    ];
    const plain = (choices: number, transforms: number, id = "ng-object"): CoursePattern => ({
      ...umAspect,
      id,
      drills: {
        frames: [],
        choices: Array.from({ length: choices }, (_, i) => choice(i + 1)),
        transforms: Array.from({ length: transforms }, (_, i) => transform(i + 1)),
      },
    });
    const drillsOf = async (teaches: CoursePattern[]) => {
      const { exercises, rejected } = await stub.generate(lessonWith(teaches), [kain]);
      expect(rejected).toEqual([]);
      return exercises.filter((e) => e.patterns.length);
    };

    it("takes a further choice when the first choice and transform make only two", async () => {
      const tagged = await drillsOf([plain(3, 2)]);
      expect(tagged.map((e) => e.type).sort()).toEqual(["fill_blank", "fill_blank", "transform"]);
    });

    it("takes a further transform when the pattern has only one choice", async () => {
      const tagged = await drillsOf([plain(1, 3)]);
      expect(tagged.map((e) => e.type).sort()).toEqual(["fill_blank", "transform", "transform"]);
    });

    it("stops at three and leaves a pattern that already has three alone", async () => {
      expect(await drillsOf([plain(5, 5)])).toHaveLength(3);
      const rich = await drillsOf([umAspect]); // conjugations, choice, transform and paradigm: 5 drills
      expect(rich.filter((e) => e.type === "fill_blank")).toHaveLength(1);
    });

    it("gives what it has when a pattern cannot reach three", async () => {
      expect(await drillsOf([plain(1, 1)])).toHaveLength(2);
    });

    it("still shares the cap between patterns", async () => {
      const tagged = await drillsOf([plain(3, 3, "ng-object"), plain(3, 3, "si-names")]);
      expect(tagged).toHaveLength(MAX_GRAMMAR_DRILLS);
      expect(new Set(tagged.flatMap((e) => e.patterns))).toEqual(new Set(["ng-object", "si-names"]));
    });
  });

  it("practises a pattern the lesson only uses with a single drill", async () => {
    const { exercises } = await stub.generate(lessonWith([], [umAspect]), [kain]);
    const tagged = exercises.filter((e) => e.patterns.length);
    expect(tagged).toHaveLength(1);
    expect(tagged[0].patterns).toEqual(["um-aspect"]);
  });

  it("picks a fresh choice when filling the first blank would repeat a card example", () => {
    const pattern: CoursePattern = {
      ...umAspect,
      id: "ng-object",
      examples: [["Kumain siya ng isda kahapon!", "She ate fish yesterday."]],
      drills: {
        frames: [],
        transforms: [],
        choices: [
          umAspect.drills.choices[0],
          ["___ ako ng isda kahapon.", "I ate fish yesterday.", ["kumain", "kakain"], 0, [null, "Future."]],
        ],
      },
    };
    const { drills, rejected } = buildGrammarDrills(lessonWith([pattern]), [kain], rand);
    expect(drills).toEqual([
      expect.objectContaining({ payload: expect.objectContaining({ sentence: "___ ako ng isda kahapon." }) }),
    ]);
    expect(rejected).toEqual([]);
  });

  it("rotates uses drills across lessons instead of always picking the first choice", async () => {
    const multi: CoursePattern = {
      ...umAspect,
      id: "ng-object",
      drills: {
        frames: [],
        transforms: [],
        choices: [
          ["___ siya ng isda kahapon.", "She ate fish yesterday.", ["kumain", "kakain"], 0, [null, "Future."]],
          ["___ ako ng isda kahapon.", "I ate fish yesterday.", ["kumain", "kakain"], 0, [null, "Future."]],
          ["Kahapon, ___ siya ng isda.", "Yesterday, she ate fish.", ["kumain", "kakain"], 0, [null, "Future."]],
        ],
      },
    };
    const picked = new Set<string>();
    for (const [slug, index] of [
      ["skill-a", 0],
      ["skill-b", 0],
      ["skill-c", 1],
      ["skill-d", 1],
      ["skill-e", 2],
    ] as const) {
      const base = lessonWith([], [multi]);
      const req = { ...base, skill: { ...base.skill, slug }, lesson: { ...base.lesson, index } };
      const { exercises } = await stub.generate(req, [kain]);
      const drill = exercises.find((e) => e.patterns.length);
      if (drill?.type === "fill_blank") picked.add(drill.payload.sentence);
    }
    expect(picked.size).toBeGreaterThan(1);
  });

  it("lets paradigm drills and transforms reach a two-pattern lesson under the 5-drill cap", async () => {
    const roots: CoursePattern = {
      ...umAspect,
      id: "roots",
      drills: { frames: [], transforms: [], choices: umAspect.drills.choices },
    };
    const lutoEntry: VerbEntry = { ...kainEntry, root: "luto", glottal: true };
    const luto: VerbTableData = { root: "luto", affix: "um", en: "to cook", forms: conjugate(lutoEntry, "um") };
    const base = lessonWith([umAspect, roots]);
    const req = { ...base, grammar: { ...base.grammar, verbs: [kainEntry, lutoEntry] } };
    const { exercises } = await stub.generate(req, [kain, luto]);
    const umTypes = new Set(exercises.filter((e) => e.patterns.includes("um-aspect")).map((e) => e.type));
    expect(umTypes).toContain("conjugate");
    expect(umTypes).toContain("transform");
    expect(umTypes).toContain("paradigm");
  });

  it("prefers related roots as find_root distractors", () => {
    const lutoEntry: VerbEntry = { root: "luto", en: "cook", affixes: ["mag"], glottal: true, stem: null, forms: {} };
    const laroEntry: VerbEntry = { root: "laro", en: "play", affixes: ["mag"], glottal: false, stem: null, forms: {} };
    const tulogEntry: VerbEntry = {
      root: "tulog",
      en: "sleep",
      affixes: ["ma"],
      glottal: false,
      stem: null,
      forms: {},
    };
    const upoEntry: VerbEntry = { root: "upo", en: "sit", affixes: ["um"], glottal: true, stem: null, forms: {} };
    const tables: VerbTableData[] = [
      { root: "luto", affix: "mag", en: "cook", forms: conjugate(lutoEntry, "mag") },
      { root: "laro", affix: "mag", en: "play", forms: conjugate(laroEntry, "mag") },
      { root: "tulog", affix: "ma", en: "sleep", forms: conjugate(tulogEntry, "ma") },
      { root: "upo", affix: "um", en: "sit", forms: conjugate(upoEntry, "um") },
    ];
    const findRootPattern: CoursePattern = {
      ...umAspect,
      id: "find-the-root",
      drills: { frames: [], transforms: [], choices: [] },
    };
    const lutoWord = {
      tl: "nagluto",
      en: "cooked",
      accept: [],
      pos: "verb" as const,
      ex: ["Nagluto siya.", "She cooked."] as [string, string],
      exAccept: [],
    };
    const laroWord = { ...lutoWord, tl: "naglaro", ex: ["Naglaro siya.", "She played."] as [string, string] };
    const tulogWord = { ...lutoWord, tl: "natulog", ex: ["Natulog siya.", "She slept."] as [string, string] };
    const base = lessonWith([findRootPattern]);
    const req = {
      ...base,
      words: [lutoWord],
      allWords: [lutoWord, laroWord, tulogWord],
      grammar: { ...base.grammar, verbs: [lutoEntry, laroEntry, tulogEntry, upoEntry] },
    };
    const { drills } = buildGrammarDrills(req, tables, rand);
    const q = drills.find((d) => d.type === "find_root");
    if (q?.type !== "find_root") throw new Error("no find_root");
    expect(q.payload.root).toBe("luto");
    expect(q.payload.options).toEqual(expect.arrayContaining(["luto", "laro", "tulog"]));
    expect(q.payload.options).not.toContain("upo");
  });

  it("tags no vocabulary drill, whatever tables are passed", async () => {
    const grammarTypes: ExerciseType[] = ["fill_blank", "conjugate", "find_root", "transform", "paradigm"];
    for (const req of realRequests) {
      const { exercises } = await stub.generate(req, [kain]);
      const own = new Set([...req.grammar.teaches, ...req.grammar.uses].map((p) => p.id));
      for (const e of exercises.filter((x) => x.patterns.length)) {
        expect(grammarTypes, `${req.lesson.title}: ${e.type}`).toContain(e.type);
        expect(
          e.patterns.every((id) => own.has(id)),
          req.lesson.title,
        ).toBe(true);
      }
      // A lesson with no grammar has nothing to tag.
      if (own.size === 0)
        expect(
          exercises.every((e) => e.patterns.length === 0),
          req.lesson.title,
        ).toBe(true);
    }
  });

  it("builds only checked, capped, correctly tagged grammar drills for the real lessons", async () => {
    // Holds for whatever patterns and approved tables the course ships (none yet is a pass).
    const tables = loadApprovedVerbs();
    for (const req of realRequests) {
      const { exercises } = await stub.generate(req, tables);
      const tagged = exercises.filter((e) => e.patterns.length);
      expect(tagged.length, req.lesson.title).toBeLessThanOrEqual(MAX_GRAMMAR_DRILLS);
      for (const pattern of req.grammar.teaches) {
        expect(
          tagged.some((e) => e.patterns.includes(pattern.id)),
          req.lesson.title,
        ).toBe(true);
      }
      for (const e of tagged) {
        expect(() => parseExercise(e.type, e.payload), req.lesson.title).not.toThrow();
        expect(checkDrill(e, req, tables), `${req.lesson.title}: ${e.type}`).toBeNull();
      }
    }
  });

  it("leaves vocabulary-only lessons exactly as they were before grammar existed", async () => {
    // Fixture: the stub's output for two shipped lessons at e2c77a7 (before grammar drills), without `patterns`.
    const fixture = JSON.parse(
      fs.readFileSync(path.join(__dirname, "vocabulary-lessons.fixture.json"), "utf8"),
    ) as Record<string, unknown[]>;
    const requests = new Map<string, (typeof allRequests)[number]>(
      course.units.flatMap((u) =>
        u.skills.flatMap((s) =>
          s.lessons.map((_, i) => [`${s.slug}#${i}`, withoutGrammar(lessonRequest(course, s, i))] as const),
        ),
      ),
    );
    expect(Object.keys(fixture)).toHaveLength(2);
    for (const [key, expected] of Object.entries(fixture)) {
      const { exercises } = await stub.generate(requests.get(key)!, [kain]);
      expect(
        exercises.map(({ type, payload }) => ({ type, payload })),
        key,
      ).toEqual(expected);
    }
  });

  it("is deterministic for grammar lessons too", async () => {
    const req = lessonWith([umAspect]);
    expect(await stub.generate(req, [kain])).toEqual(await stub.generate(req, [kain]));
  });
});

/** Fake Anthropic client that returns a canned tool_use block. */
function fakeClient(input: unknown): MessagesClient & { calls: unknown[] } {
  const calls: unknown[] = [];
  return {
    calls,
    messages: {
      create: async (params: unknown) => {
        calls.push(params);
        return { content: [{ type: "tool_use", name: "submit_exercises", input }] };
      },
    },
  };
}

describe("ClaudeGenerator", () => {
  const req = allRequests[0];

  it("sends the word list and forces the structured tool", async () => {
    const client = fakeClient({ exercises: [] });
    await new ClaudeGenerator({ client, model: "claude-sonnet-5-5" }).generate(req);
    const params = client.calls[0] as { model: string; tool_choice: { name: string }; messages: { content: string }[] };
    expect(params.model).toBe("claude-sonnet-5-5");
    expect(params.tool_choice.name).toBe("submit_exercises");
    expect(params.messages[0].content).toContain("kumusta");
  });

  it("keeps valid exercises and reports invalid ones instead of failing the batch", async () => {
    const client = fakeClient({
      exercises: [
        {
          type: "select_translation",
          payload: { prompt: "salamat", promptLang: "tl", options: ["thank you", "goodbye", "yes"], answerIndex: 0 },
        },
        { type: "select_translation", payload: { prompt: "oo", promptLang: "tl", options: ["yes"], answerIndex: 4 } },
        { type: "dance", payload: {} },
      ],
    });
    const out = await new ClaudeGenerator({ client, model: "m" }).generate(req);
    expect(out.exercises).toHaveLength(1);
    expect(out.rejected).toHaveLength(2);
  });

  it("throws a clear error when the model does not call the tool", async () => {
    const client: MessagesClient = {
      messages: { create: async () => ({ content: [{ type: "text", text: "Sorry" }] }) },
    };
    await expect(new ClaudeGenerator({ client, model: "m" }).generate(req)).rejects.toThrow(/tool/);
  });
});

describe("selectGenerator", () => {
  it("uses the stub when no API key is configured", () => {
    expect(selectGenerator({}).provider).toBe("stub");
  });

  it("uses Claude when an API key is present", () => {
    expect(selectGenerator({ ANTHROPIC_API_KEY: "sk-test" }).provider).toBe("claude");
  });

  it("honours an explicit CONTENT_GENERATOR=stub even with a key", () => {
    expect(selectGenerator({ ANTHROPIC_API_KEY: "sk-test", CONTENT_GENERATOR: "stub" }).provider).toBe("stub");
  });

  it("refuses CONTENT_GENERATOR=claude without a key", () => {
    expect(() => selectGenerator({ CONTENT_GENERATOR: "claude" })).toThrow(/ANTHROPIC_API_KEY/);
  });
});
