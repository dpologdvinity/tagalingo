/**
 * Test-only (never imported by app code): what the shipped content can actually deliver today, from
 * `course.yaml` and the exported exercise files. The course file lists every planned unit, but only
 * units with approved exercises can be played, so a catalogue rung is "reachable" only if this says so.
 */
import fs from "node:fs";
import path from "node:path";
import { loadCourseFile } from "@/lib/content/course";
import { CONTENT_DIR, COURSE_FILE } from "@/lib/content/paths";
import { MIN_TEST_POOL, UNTESTABLE_TYPES } from "@/lib/game/assessment";
import { LEGENDARY_MIN_POOL, LEGENDARY_TYPES_EXCLUDED } from "@/lib/game/legendary";

type ExerciseFile = { skill: string; lessons: { order: number; exercises: { type: string }[] }[] };
type LessonCounts = { all: number; testable: number; legendary: number };

/** Skill slug → lesson order → exercises, testable ones and ones a Legendary run can draw, in the exported files. */
function exerciseCounts() {
  const dir = path.join(CONTENT_DIR, "exercises");
  const out = new Map<string, Map<number, LessonCounts>>();
  for (const file of fs.readdirSync(dir).filter((f) => f.endsWith(".json"))) {
    const data = JSON.parse(fs.readFileSync(path.join(dir, file), "utf8")) as ExerciseFile;
    const lessons = new Map<number, LessonCounts>();
    const drawable = (excluded: readonly string[]) => (l: ExerciseFile["lessons"][number]) =>
      l.exercises.filter((e) => !excluded.includes(e.type)).length;
    for (const l of data.lessons) {
      const testable = drawable(UNTESTABLE_TYPES)(l);
      lessons.set(l.order, { all: l.exercises.length, testable, legendary: drawable(LEGENDARY_TYPES_EXCLUDED)(l) });
    }
    out.set(data.skill, lessons);
  }
  return out;
}

/** Units whose every lesson has exercises and that hold enough testable ones for a checkpoint. */
export function checkpointableUnits(): number {
  const counts = exerciseCounts();
  return loadCourseFile(COURSE_FILE).units.filter((u) => {
    const lessons = u.skills.flatMap((s) => s.lessons.map((_, i) => counts.get(s.slug)?.get(i + 1)));
    return lessons.every((l) => l && l.all > 0) && lessons.reduce((n, l) => n + (l?.testable ?? 0), 0) >= MIN_TEST_POOL;
  }).length;
}

/** Units whose every lesson has exercises and that hold enough drawable ones for a Legendary run. */
export function legendaryUnits(): number {
  const counts = exerciseCounts();
  return loadCourseFile(COURSE_FILE).units.filter((u) => {
    const lessons = u.skills.flatMap((s) => s.lessons.map((_, i) => counts.get(s.slug)?.get(i + 1)));
    return (
      lessons.every((l) => l && l.all > 0) && lessons.reduce((n, l) => n + (l?.legendary ?? 0), 0) >= LEGENDARY_MIN_POOL
    );
  }).length;
}

/** Distinct words introduced by lessons that have exercises, so a learner can finish them. */
export function playableWords(): number {
  const counts = exerciseCounts();
  return loadCourseFile(COURSE_FILE).units.reduce(
    (total, u) =>
      total +
      u.skills.reduce((sum, s) => {
        const words = s.lessons.flatMap((l, i) => ((counts.get(s.slug)?.get(i + 1)?.all ?? 0) > 0 ? l.words : []));
        return sum + new Set(words).size;
      }, 0),
    0,
  );
}
