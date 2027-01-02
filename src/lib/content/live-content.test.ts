import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { readVerbFile } from "@/lib/grammar/verbs-file";
import { loadCourseFile } from "./course";
import {
  DrillMismatchError,
  explainDrillMismatch,
  planLessonLoad,
  planVerbTableLoad,
  readLiveRelease,
} from "./live-content";
import { CONTENT_DIR, COURSE_FILE } from "./paths";

const def = loadCourseFile(COURSE_FILE);
const verbs = readVerbFile(CONTENT_DIR);
const translation = (prompt: string, answer: string) => ({
  type: "type_translation" as const,
  payload: { prompt, promptLang: "en" as const, answers: [answer] },
  source: "HUMAN" as const,
  patterns: ["some-pattern"],
});
const createdAt = new Date("2025-01-01T00:00:00Z");
/** An existing exercise row; the release owns it (`released`) unless a test says otherwise. */
const row = (
  id: string,
  entry: ReturnType<typeof translation>,
  status: "APPROVED" | "REJECTED" | "DRAFT" | "RETIRED",
  order: number,
) => ({ id, type: entry.type, payload: entry.payload, status, order, reviewNote: null, createdAt, released: true });

describe("planVerbTableLoad", () => {
  it("preserves decisions and database edits while approving matching drafts", () => {
    const [newVerb, draft, approved, rejected, editedGloss, editedForm, emptyNote] = verbs;
    const rows = [
      { ...draft, id: "draft", status: "DRAFT" as const, reviewNote: "Local note", released: false },
      { ...approved, id: "approved", status: "APPROVED" as const, released: false },
      { ...rejected, id: "rejected", status: "REJECTED" as const, released: true },
      { ...editedGloss, id: "gloss", status: "DRAFT" as const, en: "Different gloss", released: true },
      {
        ...editedForm,
        id: "form",
        status: "APPROVED" as const,
        forms: { ...editedForm.forms, infinitive: ["different"] },
        released: false,
      },
      { ...emptyNote, id: "empty-note", status: "DRAFT" as const, reviewNote: null, released: false },
    ];
    expect(
      planVerbTableLoad(
        [newVerb, draft, approved, rejected, editedGloss, editedForm, { ...emptyNote, reviewNote: "" }],
        rows,
      ),
    ).toEqual({
      additions: [newVerb],
      approvals: [
        { id: "draft", irregular: draft.irregular, reviewNote: "Local note" },
        { id: "empty-note", irregular: emptyNote.irregular, reviewNote: null },
      ],
      updates: [],
      released: ["draft", "approved", "empty-note"],
      counts: {
        added: 1,
        approvedDrafts: 2,
        updated: 0,
        kept: 1,
        warnings: [],
        conflicts: [
          `${rejected.root}/${rejected.affix} (rejected table in the database)`,
          `${editedGloss.root}/${editedGloss.affix} (draft table in the database)`,
          `${editedForm.root}/${editedForm.affix} (approved table in the database)`,
        ],
      },
    });
    expect(planVerbTableLoad([emptyNote], rows).approvals[0].reviewNote).toBe(emptyNote.reviewNote);
  });

  it("updates edited tables the release owns in place and reports approved tables it doesn't list", () => {
    const [shipped, studio, unlisted] = verbs;
    const corrected = { ...shipped, en: "Corrected gloss", reviewNote: "" };
    const studioEdit = { ...studio, forms: { ...studio.forms, infinitive: ["different"] } };
    const rows = [
      { ...shipped, id: "shipped", status: "APPROVED" as const, released: true },
      { ...studioEdit, id: "studio", status: "APPROVED" as const, released: false },
      { ...unlisted, id: "unlisted", status: "APPROVED" as const, released: true },
    ];
    expect(planVerbTableLoad([corrected, studio], rows)).toEqual({
      additions: [],
      approvals: [],
      updates: [
        {
          id: "shipped",
          en: "Corrected gloss",
          forms: shipped.forms,
          irregular: shipped.irregular,
          reviewNote: shipped.reviewNote || null,
        },
      ],
      released: ["shipped"],
      counts: {
        added: 0,
        approvedDrafts: 0,
        updated: 1,
        kept: 0,
        conflicts: [`${studio.root}/${studio.affix} (approved table in the database)`],
        warnings: [`${unlisted.root}/${unlisted.affix} is approved in the database but not in verbs.json (kept)`],
      },
    });
    // Once loaded, the corrected table is kept as it is.
    const loaded = [{ ...rows[0], ...corrected, reviewNote: shipped.reviewNote }];
    expect(planVerbTableLoad([corrected], loaded)).toMatchObject({ updates: [], counts: { kept: 1, updated: 0 } });
  });
});

describe("planLessonLoad", () => {
  it("deduplicates exact payloads, prioritizes approvals and rejections, and appends changed payloads", () => {
    const approved = translation("rice", "kanin");
    const rejected = translation("fish", "isda");
    const draft = translation("I", "ako");
    const updated = translation("rice", "bigas");
    const rows = [
      row("approved-draft", approved, "DRAFT", 1),
      row("approved-rejected", approved, "REJECTED", 2),
      row(
        "approved",
        { ...approved, payload: { answers: ["kanin"], promptLang: "en", prompt: " rice " } },
        "APPROVED",
        3,
      ),
      row("rejected-draft", rejected, "DRAFT", 4),
      row("rejected", rejected, "REJECTED", 5),
      { ...row("draft", draft, "DRAFT", 6), reviewNote: "Local note" },
      { ...row("invalid", draft, "APPROVED", 7), payload: {}, released: false },
    ];
    const exported = { order: 1, title: "Practice", exercises: [approved, rejected, draft, updated, updated] };
    expect(planLessonLoad("skill", exported, rows, [])).toEqual({
      additions: [{ ...updated, reviewNote: null, order: 3 }],
      approvals: [{ id: "draft", reviewNote: "Local note", patterns: draft.patterns, order: 2 }],
      reorders: [
        { id: "approved", order: 1 },
        { id: "invalid", order: 4 },
      ],
      retirements: [],
      released: ["approved", "draft"],
      counts: {
        added: 1,
        approvedDrafts: 1,
        restored: 0,
        retired: 0,
        reordered: 2,
        kept: 2,
        conflicts: ["skill lesson 1 exercise 2 (rejected in the database)"],
        warnings: ["skill lesson 1: approved exercise invalid is not in the release (kept)"],
      },
    });
  });

  it("retires edited and removed exercises the release owns and keeps the ones it doesn't", () => {
    const [kept, edited, removed, studio] = [
      translation("rice", "kanin"),
      translation("fish", "isda"),
      translation("I", "ako"),
      translation("water", "tubig"),
    ];
    const corrected = translation("fish", "isda o lamang-dagat");
    const rows = [
      row("kept", kept, "APPROVED", 1),
      row("edited", edited, "APPROVED", 2),
      row("removed", removed, "APPROVED", 3),
      { ...row("studio", studio, "APPROVED", 4), released: false },
      row("retired", translation("old", "luma"), "RETIRED", 5),
    ];
    const exported = { order: 1, title: "Practice", exercises: [corrected, kept] };
    expect(planLessonLoad("skill", exported, rows, [])).toEqual({
      additions: [{ ...corrected, reviewNote: null, order: 1 }],
      approvals: [],
      reorders: [
        { id: "kept", order: 2 },
        { id: "studio", order: 3 },
      ],
      retirements: ["edited", "removed"],
      released: ["kept"],
      counts: {
        added: 1,
        approvedDrafts: 0,
        restored: 0,
        retired: 2,
        reordered: 2,
        kept: 1,
        conflicts: [],
        warnings: ["skill lesson 1: approved exercise studio is not in the release (kept)"],
      },
    });
  });

  it("restores a retired exercise when a release ships it again, and changes nothing once loaded", () => {
    const original = translation("fish", "isda");
    const corrected = translation("fish", "isda o lamang-dagat");
    const exported = { order: 1, title: "Practice", exercises: [original] };
    const rows = [row("original", original, "RETIRED", 1), row("corrected", corrected, "APPROVED", 2)];
    expect(planLessonLoad("skill", exported, rows, [])).toMatchObject({
      additions: [],
      approvals: [{ id: "original", order: 1 }],
      retirements: ["corrected"],
      released: ["original"],
      counts: { restored: 1, retired: 1, approvedDrafts: 0 },
    });
    const loaded = [row("original", original, "APPROVED", 1), row("corrected", corrected, "RETIRED", 2)];
    expect(planLessonLoad("skill", exported, loaded, [])).toMatchObject({
      additions: [],
      approvals: [],
      reorders: [],
      retirements: [],
      counts: { kept: 1, added: 0, restored: 0, retired: 0, reordered: 0, warnings: [] },
    });
  });

  it("publishes new rows only for matching drafts old enough to affect legacy attempts", () => {
    const draft = translation("I", "ako");
    const exported = { order: 1, title: "Practice", exercises: [{ ...draft, reviewNote: "Shipped note" }] };
    const rows = [{ ...row("draft", draft, "DRAFT", 1), released: false }];
    expect(planLessonLoad("skill", exported, rows, [], createdAt)).toMatchObject({
      additions: [{ ...draft, reviewNote: "Shipped note", order: 1 }],
      approvals: [],
    });
    expect(planLessonLoad("skill", exported, rows, [], new Date(createdAt.getTime() - 1))).toMatchObject({
      additions: [],
      approvals: [{ id: "draft", reviewNote: "Shipped note", patterns: draft.patterns, order: 1 }],
    });
  });

  it("identifies a drill that disagrees with the merged approved verb tables", () => {
    const { root, affix, forms } = verbs.find((table) => table.root === "kain" && table.affix === "um")!;
    const exported = {
      order: 1,
      title: "Practice",
      exercises: [
        {
          type: "conjugate" as const,
          payload: {
            sentence: "___ ako.",
            translation: "I will eat.",
            root,
            affix,
            form: "contemplated",
            answers: [forms.contemplated[0]],
          },
          source: "HUMAN" as const,
          patterns: [],
        },
      ],
    };
    expect(() => planLessonLoad("skill", exported, [], [])).toThrow(/skill lesson 1 exercise 1: No approved table/);
    expect(planLessonLoad("skill", exported, [], verbs).counts.added).toBe(1);
    // A drill already approved is checked too: verbs.json may have just corrected its table.
    const [entry] = exported.exercises;
    const kept = {
      id: "kept",
      ...entry,
      status: "APPROVED" as const,
      order: 1,
      reviewNote: null,
      createdAt,
      released: true,
    };
    const corrected = { root, affix, en: "eat", forms: { ...forms, contemplated: ["kakainin"] } };
    expect(() => planLessonLoad("skill", exported, [kept], [corrected])).toThrow(/skill lesson 1 exercise 1:/);
  });
});

describe("explainDrillMismatch", () => {
  const conflicts = ["kain/um (approved table in the database)", "kain/mag (rejected table in the database)"];

  it("names the conflicting table behind a drill and says how to fix it", () => {
    const message = explainDrillMismatch(
      new DrillMismatchError("s lesson 1 exercise 2: Answer", "kain", "um"),
      conflicts,
    );
    expect(message.split("\n")).toEqual([
      "s lesson 1 exercise 2: Answer",
      "Verb table kain/um in the database differs from verbs.json (approved table in the database), most likely changed in Studio and not exported.",
      "Export it (`npm run content:export`) and commit it, or revert it in Studio, then redeploy.",
      "Nothing was loaded; the previous release keeps serving.",
    ]);
  });

  it("lists every affix for a root-only drill, and points at the files when no table conflicts", () => {
    expect(explainDrillMismatch(new DrillMismatchError("find root", "kain"), conflicts)).toContain("kain/mag");
    expect(explainDrillMismatch(new DrillMismatchError("drill", "inom", "um"), conflicts).split("\n")[1]).toBe(
      "Fix the drill or its table in verbs.json, then redeploy.",
    );
  });
});

describe("readLiveRelease", () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(path.join(tmpdir(), "tagalingo-release-"));
    mkdirSync(path.join(dir, "exercises"));
    mkdirSync(path.join(dir, "grammar"));
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it("accepts the shipped release and an empty export", () => {
    const shipped = readLiveRelease(def, CONTENT_DIR);
    expect(shipped).toMatchObject({ verbs });
    expect(shipped.stories.map((s) => s.slug)).toContain("sa-bahay-ni-lola");
    expect(readLiveRelease(def, dir)).toEqual({ exercises: [], verbs: [], stories: [] });
  });

  it("rejects a release with an invalid story, before touching the database", () => {
    mkdirSync(path.join(dir, "stories"), { recursive: true });
    writeFileSync(path.join(dir, "stories", "bad.json"), JSON.stringify({ slug: "bad" }));
    expect(() => readLiveRelease(def, dir)).toThrow(/bad\.json: Invalid story file/);
  });

  it("rejects malformed and mismatched exercise files", () => {
    const skill = def.units[0].skills[0];
    const file = path.join(dir, "exercises", `${skill.slug}.json`);
    writeFileSync(file, "{");
    expect(() => readLiveRelease(def, dir)).toThrow(new RegExp(`${skill.slug}\\.json`));
    writeFileSync(
      file,
      JSON.stringify({ skill: skill.slug, lessons: [{ order: 1, title: "Different lesson", exercises: [] }] }),
    );
    expect(() => readLiveRelease(def, dir)).toThrow(/Different lesson.*course.yaml/);
  });

  it("rejects duplicate verb tables and unreviewed conjugation changes", () => {
    const [verb] = verbs;
    const file = path.join(dir, "grammar", "verbs.json");
    writeFileSync(file, JSON.stringify({ verbs: [verb, verb] }));
    expect(() => readLiveRelease(def, dir)).toThrow(/more than once/);
    writeFileSync(
      file,
      JSON.stringify({ verbs: [{ ...verb, irregular: [], forms: { ...verb.forms, completed: ["different"] } }] }),
    );
    expect(() => readLiveRelease(def, dir)).toThrow(/completed.*not marked irregular/);
  });
});
