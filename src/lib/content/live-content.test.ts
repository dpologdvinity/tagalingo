import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { readVerbFile } from "@/lib/grammar/verbs-file";
import { loadCourseFile } from "./course";
import { planLessonLoad, planVerbTableLoad, readLiveRelease } from "./live-content";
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

describe("planVerbTableLoad", () => {
  it("preserves decisions and database edits while approving matching drafts", () => {
    const [newVerb, draft, approved, rejected, editedGloss, editedForm, emptyNote] = verbs;
    const rows = [
      { ...draft, id: "draft", status: "DRAFT" as const, reviewNote: "Local note" },
      { ...approved, id: "approved", status: "APPROVED" as const },
      { ...rejected, id: "rejected", status: "REJECTED" as const },
      { ...editedGloss, id: "gloss", status: "DRAFT" as const, en: "Different gloss" },
      {
        ...editedForm,
        id: "form",
        status: "APPROVED" as const,
        forms: { ...editedForm.forms, infinitive: ["different"] },
      },
      { ...emptyNote, id: "empty-note", status: "DRAFT" as const, reviewNote: null },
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
      counts: {
        added: 1,
        approvedDrafts: 2,
        kept: 1,
        conflicts: [
          `${rejected.root}/${rejected.affix} (rejected table in the database)`,
          `${editedGloss.root}/${editedGloss.affix} (draft table in the database)`,
          `${editedForm.root}/${editedForm.affix} (approved table in the database)`,
        ],
      },
    });
    expect(planVerbTableLoad([emptyNote], rows).approvals[0].reviewNote).toBe(emptyNote.reviewNote);
  });
});

describe("planLessonLoad", () => {
  it("deduplicates exact payloads, prioritizes approvals and rejections, and appends changed payloads", () => {
    const approved = translation("rice", "kanin");
    const rejected = translation("fish", "isda");
    const draft = translation("I", "ako");
    const updated = translation("rice", "bigas");
    const row = (
      id: string,
      entry: typeof approved,
      status: "APPROVED" | "REJECTED" | "DRAFT",
      reviewNote: string | null = null,
    ) => ({
      id,
      type: entry.type,
      payload: entry.payload,
      status,
      reviewNote,
      createdAt,
    });
    const rows = [
      row("approved-draft", approved, "DRAFT"),
      row("approved-rejected", approved, "REJECTED"),
      row("approved", { ...approved, payload: { answers: ["kanin"], promptLang: "en", prompt: " rice " } }, "APPROVED"),
      row("rejected-draft", rejected, "DRAFT"),
      row("rejected", rejected, "REJECTED"),
      row("draft", draft, "DRAFT", "Local note"),
      { ...row("invalid", draft, "APPROVED"), payload: {} },
    ];
    const exported = { order: 1, title: "Practice", exercises: [approved, rejected, draft, updated, updated] };
    expect(planLessonLoad("skill", exported, rows, [])).toEqual({
      additions: [{ ...updated, reviewNote: null }],
      approvals: [{ id: "draft", reviewNote: "Local note", patterns: draft.patterns }],
      counts: {
        added: 1,
        approvedDrafts: 1,
        kept: 2,
        conflicts: ["skill lesson 1 exercise 2 (rejected in the database)"],
      },
    });
  });

  it("publishes new rows only for matching drafts old enough to affect legacy attempts", () => {
    const draft = translation("I", "ako");
    const exported = { order: 1, title: "Practice", exercises: [{ ...draft, reviewNote: "Shipped note" }] };
    const rows = [{ ...draft, id: "draft", status: "DRAFT" as const, reviewNote: null, createdAt }];
    expect(planLessonLoad("skill", exported, rows, [], createdAt)).toMatchObject({
      additions: [{ ...draft, reviewNote: "Shipped note" }],
      approvals: [],
    });
    expect(planLessonLoad("skill", exported, rows, [], new Date(createdAt.getTime() - 1))).toMatchObject({
      additions: [],
      approvals: [{ id: "draft", reviewNote: "Shipped note", patterns: draft.patterns }],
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
    expect(readLiveRelease(def, CONTENT_DIR)).toMatchObject({ verbs });
    expect(readLiveRelease(def, dir)).toEqual({ exercises: [], verbs: [] });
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
