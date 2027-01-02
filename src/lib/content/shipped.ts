/**
 * Checks for the course content that ships in the repo, without a database.
 *
 * `content/<lang>/exercises/*.json` is normally only validated when the seed imports it, so a
 * broken export would surface as a failed deploy. `checkShippedContent` runs the same rules as
 * `importApprovedExercises` (export format, skill and lesson exist in course.yaml, every payload
 * passes `parseExercise`, every pattern tag names a pattern in course.yaml) as a pure function, collects `lintExercise` warnings, and counts what
 * ships; `loadShippedContent` also checks that `grammar/verbs.json` parses and that every story in `stories/*.json`
 * passes `parseStory` and the story vocabulary check (`checkShippedStories`). The unit suite runs it on the real
 * content and CI prints `formatContentReport` to the job summary.
 */
import fs from "node:fs";
import path from "node:path";
import { z } from "zod";
import type { VerbTableData } from "../grammar/analyse";
import { loadApprovedVerbs, readVerbFile } from "../grammar/verbs-file";
import { storyVocabIssues } from "../grammar/vocab-check";
import { loadCourseFile, type CourseDefinition } from "./course";
import { EXERCISE_TYPES, ExerciseValidationError, lintExercise, parseExercise, type ExerciseType } from "./schema";
import { parseStory, storyCounts, StoryValidationError, type StoryFile } from "./story-schema";

/** One `content/<lang>/exercises/<skill>.json` file, as written by `exportApprovedExercises`. */
export const exportFileSchema = z.object({
  skill: z.string(),
  lessons: z.array(
    z.object({
      order: z.number().int().positive(),
      title: z.string(),
      exercises: z.array(
        z.object({
          type: z.enum(EXERCISE_TYPES),
          payload: z.unknown(),
          source: z.enum(["HUMAN", "CLAUDE", "STUB"]),
          reviewNote: z.string().nullish(),
          /**
           * Slugs of the grammar patterns the exercise drills; absent in files exported before patterns
           * existed. A slug may appear once: the seed stores one tag per pattern, and a repeat would fail it.
           */
          patterns: z
            .array(z.string())
            .superRefine((slugs, ctx) => {
              for (const slug of new Set(slugs.filter((s, i) => slugs.indexOf(s) !== i)))
                ctx.addIssue({ code: "custom", message: `pattern "${slug}" is listed more than once` });
            })
            .default([]),
        }),
      ),
    }),
  ),
});
export type ExportFile = z.infer<typeof exportFileSchema>;

/** Exercise counts for one skill. `lessons` is the number of lessons course.yaml defines. */
export type SkillContentStats = {
  slug: string;
  title: string;
  lessons: number;
  lessonsWithExercises: number;
  exercises: number;
  byType: Partial<Record<ExerciseType, number>>;
};

/** One shipped story, as the report lists it. */
export type StoryContentStats = {
  slug: string;
  unit: string;
  order: number;
  title: string;
  lines: number;
  questions: number;
};

export type ShippedContentReport = {
  /** Problems that would make the seed fail or a learner see broken content. */
  errors: string[];
  /** Reviewer-facing `lintExercise` warnings; reported, never fatal. */
  warnings: string[];
  /** Every skill in course.yaml order, including skills with no shipped exercises yet. */
  skills: SkillContentStats[];
  /** Shipped stories in course order (filled by `loadShippedContent`). */
  stories: StoryContentStats[];
  totals: {
    files: number;
    lessons: number;
    lessonsWithExercises: number;
    exercises: number;
    byType: Partial<Record<ExerciseType, number>>;
  };
};

/** A file name plus its parsed-but-unvalidated JSON. */
export type RawContentFile = { name: string; raw: unknown };

const increment = <K extends string>(counts: Partial<Record<K, number>>, key: K) => {
  counts[key] = (counts[key] ?? 0) + 1;
};

/** Validate shipped exercise files against the course definition and count what they contain. */
export function checkShippedContent(course: CourseDefinition, files: RawContentFile[]): ShippedContentReport {
  const errors: string[] = [];
  const warnings: string[] = [];
  const skills = course.units.flatMap((u) => u.skills);
  const stats = new Map<string, SkillContentStats>(
    skills.map((s) => [
      s.slug,
      { slug: s.slug, title: s.title, lessons: s.lessons.length, lessonsWithExercises: 0, exercises: 0, byType: {} },
    ]),
  );
  const shippedIn = new Map<string, string>();
  const patternIds = new Set(course.grammar.map((p) => p.id));

  for (const { name, raw } of files) {
    const parsed = exportFileSchema.safeParse(raw);
    if (!parsed.success) {
      const summary = parsed.error.issues.map((i) => `${i.path.join(".") || "file"}: ${i.message}`).join("; ");
      errors.push(`${name}: not a valid export file — ${summary}`);
      continue;
    }
    const file = parsed.data;
    const skill = stats.get(file.skill);
    if (!skill) {
      errors.push(`${name}: skill "${file.skill}" is not in course.yaml`);
      continue;
    }
    const earlier = shippedIn.get(file.skill);
    if (earlier) {
      errors.push(`${name}: skill "${file.skill}" is already shipped in ${earlier}`);
      continue;
    }
    shippedIn.set(file.skill, name);

    const seenOrders = new Set<number>();
    for (const lesson of file.lessons) {
      // The seed would import both copies into one lesson with clashing exercise orders.
      if (seenOrders.has(lesson.order)) {
        errors.push(`${name} › lesson ${lesson.order}: listed more than once`);
        continue;
      }
      seenOrders.add(lesson.order);
      if (lesson.order > skill.lessons) {
        errors.push(
          `${name} › lesson ${lesson.order}: "${file.skill}" only has ${skill.lessons} lessons in course.yaml`,
        );
        continue;
      }
      if (lesson.exercises.length) skill.lessonsWithExercises += 1;
      for (const [i, exercise] of lesson.exercises.entries()) {
        const where = `${name} › lesson ${lesson.order} › exercise ${i + 1}`;
        try {
          const ex = parseExercise(exercise.type, exercise.payload);
          // The seed resolves tags by slug and would fail on one that course.yaml does not define.
          for (const slug of exercise.patterns)
            if (!patternIds.has(slug)) errors.push(`${where}: tagged with unknown grammar pattern "${slug}"`);
          for (const warning of lintExercise(ex)) warnings.push(`${where}: ${warning}`);
          skill.exercises += 1;
          increment(skill.byType, ex.type);
        } catch (err) {
          if (!(err instanceof ExerciseValidationError)) throw err;
          errors.push(`${where}: ${err.message}`);
        }
      }
    }
  }

  const all = [...stats.values()];
  const byType: Partial<Record<ExerciseType, number>> = {};
  for (const s of all)
    for (const [type, n] of Object.entries(s.byType))
      byType[type as ExerciseType] = (byType[type as ExerciseType] ?? 0) + n;
  return {
    errors,
    warnings,
    skills: all,
    stories: [],
    totals: {
      files: files.length,
      lessons: all.reduce((n, s) => n + s.lessons, 0),
      lessonsWithExercises: all.reduce((n, s) => n + s.lessonsWithExercises, 0),
      exercises: all.reduce((n, s) => n + s.exercises, 0),
      byType,
    },
  };
}

/** Read the exported exercise files, collecting unreadable files for the content report. */
export function readShippedExerciseFiles(contentDir: string) {
  return readJsonFiles(path.join(contentDir, "exercises"));
}

/** Read the story files (`stories/*.json`), collecting unreadable files for the content report. */
export function readShippedStoryFiles(contentDir: string) {
  return readJsonFiles(path.join(contentDir, "stories"));
}

/** Every `*.json` file in `dir`, sorted by name; a missing directory holds none. */
function readJsonFiles(dir: string) {
  const names = fs.existsSync(dir)
    ? fs
        .readdirSync(dir)
        .filter((f) => f.endsWith(".json"))
        .sort()
    : [];
  const files: RawContentFile[] = [];
  const unreadable: string[] = [];
  for (const name of names) {
    try {
      files.push({ name, raw: JSON.parse(fs.readFileSync(path.join(dir, name), "utf8")) });
    } catch (err) {
      unreadable.push(`${name}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  return { files, unreadable };
}

/**
 * Validate story files: each passes `parseStory`, is named `<slug>.json`, has a slug and a position in its unit
 * of its own, and uses only words its unit (and earlier units) teach. Stories come back in course order: by
 * unit, then position.
 */
export function checkShippedStories(
  course: CourseDefinition,
  files: RawContentFile[],
  tables: readonly VerbTableData[],
): { errors: string[]; stories: StoryContentStats[]; parsed: StoryFile[] } {
  const errors: string[] = [];
  const parsed: StoryFile[] = [];
  const slugs = new Map<string, string>();
  const positions = new Map<string, string>();
  for (const { name, raw } of files) {
    let story: StoryFile;
    try {
      story = parseStory(raw);
    } catch (err) {
      if (!(err instanceof StoryValidationError)) throw err;
      errors.push(`${name}: ${err.message}`);
      continue;
    }
    if (name !== `${story.slug}.json`) {
      errors.push(`${name}: the file of story "${story.slug}" must be named ${story.slug}.json`);
      continue;
    }
    if (slugs.has(story.slug)) {
      errors.push(`${name}: story "${story.slug}" is shipped twice`);
      continue;
    }
    slugs.set(story.slug, name);
    const position = `${story.unit}:${story.order}`;
    const taken = positions.get(position);
    if (taken) {
      errors.push(`${name}: ${story.unit} already has a story at position ${story.order} (${taken})`);
      continue;
    }
    positions.set(position, story.slug);
    const issues = storyVocabIssues(course, story, tables);
    errors.push(...issues.map((issue) => `${name}: ${issue}`));
    if (!issues.length) parsed.push(story);
  }
  const unitAt = new Map(course.units.map((u, i) => [u.slug, i]));
  parsed.sort((a, b) => unitAt.get(a.unit)! - unitAt.get(b.unit)! || a.order - b.order);
  const stories = parsed.map((s) => ({
    slug: s.slug,
    unit: s.unit,
    order: s.order,
    title: s.title,
    ...storyCounts(s.payload),
  }));
  return { errors, stories, parsed };
}

/** The shipped stories, validated, in course order; throws listing every problem (the loaders use it). */
export function readShippedStories(course: CourseDefinition, contentDir: string): StoryFile[] {
  const { files, unreadable } = readShippedStoryFiles(contentDir);
  const { errors, parsed } = checkShippedStories(course, files, loadApprovedVerbs(contentDir));
  if (unreadable.length || errors.length) throw new Error([...unreadable, ...errors].join("\n"));
  return parsed;
}

/** Read `<contentDir>/course.yaml`, every `<contentDir>/exercises/*.json` and the stories, then check them. */
export function loadShippedContent(contentDir: string): ShippedContentReport {
  const course = loadCourseFile(path.join(contentDir, "course.yaml"));
  const { files, unreadable } = readShippedExerciseFiles(contentDir);
  const report = checkShippedContent(course, files);
  report.errors.unshift(...unreadable);
  let tables: VerbTableData[] = [];
  try {
    readVerbFile(contentDir); // throws, naming the file, when verbs.json is not valid
    tables = loadApprovedVerbs(contentDir);
  } catch (err) {
    report.errors.push(err instanceof Error ? err.message : String(err));
  }
  const stories = readShippedStoryFiles(contentDir);
  const checked = checkShippedStories(course, stories.files, tables);
  report.errors.push(...stories.unreadable, ...checked.errors);
  report.stories = checked.stories;
  return report;
}

/** Markdown summary of a report: per-skill table, exercise types, then errors and warnings. */
export function formatContentReport(report: ShippedContentReport): string {
  const { totals } = report;
  const lines = [
    "## Course content",
    "",
    `${totals.exercises} approved exercises across ${totals.lessonsWithExercises} of ${totals.lessons} lessons` +
      ` (${totals.files} exercise files).`,
    "",
    "| Skill | Lessons with exercises | Exercises |",
    "| --- | --- | --- |",
    ...report.skills.map((s) => `| ${s.title} | ${s.lessonsWithExercises} / ${s.lessons} | ${s.exercises} |`),
    `| **Total** | **${totals.lessonsWithExercises} / ${totals.lessons}** | **${totals.exercises}** |`,
    "",
    "| Exercise type | Count |",
    "| --- | --- |",
    ...EXERCISE_TYPES.filter((t) => totals.byType[t]).map((t) => `| ${t} | ${totals.byType[t]} |`),
    "",
    `${report.stories.length} ${report.stories.length === 1 ? "story" : "stories"}.`,
    ...(report.stories.length
      ? [
          "",
          "| Story | Unit | Lines | Questions |",
          "| --- | --- | --- | --- |",
          ...report.stories.map((s) => `| ${s.title} | ${s.unit} | ${s.lines} | ${s.questions} |`),
        ]
      : []),
  ];
  if (report.errors.length) {
    lines.push("", `### ❌ ${report.errors.length} errors`, "", ...report.errors.map((e) => `- ${e}`));
  }
  if (report.warnings.length) {
    lines.push(
      "",
      `<details><summary>⚠️ ${report.warnings.length} reviewer warnings</summary>`,
      "",
      ...report.warnings.map((w) => `- ${w}`),
      "",
      "</details>",
    );
  }
  return lines.join("\n") + "\n";
}
