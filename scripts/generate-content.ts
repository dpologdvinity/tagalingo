/**
 * Generate DRAFT exercises from the word list, ready for review in /studio.
 *
 *   npm run content:generate -- --skill pamimili            # every lesson of a skill
 *   npm run content:generate -- --skill pamimili --lesson 2
 *   npm run content:generate -- --empty                    # offline drafts for installed empty lessons
 *   npm run content:generate -- --skill pagkain --grammar-only   # only the grammar drills
 *   CONTENT_GENERATOR=claude ANTHROPIC_API_KEY=... npm run content:generate -- --skill mga-kulay
 *
 * The generator follows the same env rules as the app (see src/lib/content/generators/index.ts).
 * Drafts never reach learners until a reviewer approves them.
 *
 * `--grammar-only` keeps a lesson's existing exercises (approved ones included) and adds only the
 * tagged grammar drills as DRAFTs, after the lesson's 4th exercise. Drills already in the lesson are
 * skipped, so it is safe to run again.
 */
import "dotenv/config";
import { parseArgs } from "node:util";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../src/generated/prisma/client";
import { loadCourseFile } from "../src/lib/content/course";
import { selectGenerator } from "../src/lib/content/generators";
import { COURSE_FILE } from "../src/lib/content/paths";
import {
  generateDraftsForEmptyLessons,
  generateDraftsForLesson,
  syncCourseStructure,
} from "../src/lib/content/persist";
import { LOCAL_DATABASE_URL } from "../src/lib/env-defaults";

async function main() {
  const { values } = parseArgs({
    options: {
      skill: { type: "string" },
      lesson: { type: "string" },
      "grammar-only": { type: "boolean", default: false },
      empty: { type: "boolean", default: false },
    },
  });
  if (values.empty ? values.skill || values.lesson || values["grammar-only"] : !values.skill) {
    throw new Error("Usage: npm run content:generate -- [--empty | --skill <slug> [--lesson <n>] [--grammar-only]]");
  }

  const prisma = new PrismaClient({
    adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL || LOCAL_DATABASE_URL }),
  });
  try {
    const course = loadCourseFile(COURSE_FILE);
    if (values.empty) {
      const { lessons, drafts, rejected } = await generateDraftsForEmptyLessons(prisma, course);
      console.log(`Created ${drafts} drafts across ${lessons} lessons; ${rejected} generated items failed validation.`);
      if (drafts) console.log("Review them at /studio.");
      return;
    }
    await syncCourseStructure(prisma, course); // pick up any word-list edits first
    const skill = course.units.flatMap((u) => u.skills).find((s) => s.slug === values.skill);
    if (!skill) throw new Error(`Unknown skill "${values.skill}"`);
    const lessons = values.lesson ? [Number(values.lesson)] : skill.lessons.map((_, i) => i + 1);
    const generator = selectGenerator();
    console.log(`Generator: ${generator.provider} (${generator.model})`);
    for (const lessonOrder of lessons) {
      const r = await generateDraftsForLesson(
        prisma,
        generator,
        course,
        { skillSlug: skill.slug, lessonOrder },
        undefined,
        { grammarOnly: values["grammar-only"] },
      );
      console.log(
        `  ${skill.slug} lesson ${lessonOrder}: ${r.created} drafts` +
          (r.skipped ? `, ${r.skipped} already there` : "") +
          (r.rejected ? `, ${r.rejected} rejected` : ""),
      );
    }
    console.log("Review them at /studio.");
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exitCode = 1;
});
