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

type ExerciseFile = { skill: string; lessons: { order: number; exercises: { type: string }[] }[] };

/** Skill slug → lesson order → [exercises, testable exercises] in the exported files. */
function exerciseCounts() {
  const dir = path.join(CONTENT_DIR, "exercises");
  const out = new Map<string, Map<number, { all: number; testable: number }>>();
  for (const file of fs.readdirSync(dir).filter((f) => f.endsWith(".json"))) {
    const data = JSON.parse(fs.readFileSync(path.join(dir, file), "utf8")) as ExerciseFile;
    const lessons = new Map<number, { all: number; testable: number }>();
    for (const l of data.lessons) {
      const testable = l.exercises.filter((e) => !(UNTESTABLE_TYPES as readonly string[]).includes(e.type)).length;
      lessons.set(l.order, { all: l.exercises.length, testable });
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

/** Stories in `stories/*.json`: each one a learner can read counts once toward Storyteller. */
export function shippedStories(): number {
  const dir = path.join(CONTENT_DIR, "stories");
  return fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => f.endsWith(".json")).length : 0;
}
