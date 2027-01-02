/**
 * Load the reviewed course into an existing or newly migrated Postgres database (the Fly release command).
 * Afterwards every shipped lesson's approved exercises and every story's served version match content/ exactly:
 * edited or removed shipped exercises and story versions are retired (kept for learner history, never served),
 * edited verb tables are updated in place.
 * Rows approved or edited in Studio and not exported yet are kept and listed as warnings; export them
 * (`content:export`) or retire them by hand. A second run with the same files changes nothing.
 */
import "dotenv/config";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../src/generated/prisma/client";
import { loadCourseFile } from "../src/lib/content/course";
import { loadLiveContent } from "../src/lib/content/live-content";
import { CONTENT_DIR, COURSE_FILE } from "../src/lib/content/paths";
import { LOCAL_DATABASE_URL } from "../src/lib/env-defaults";

async function main() {
  const client = new PrismaClient({
    adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL || LOCAL_DATABASE_URL }),
  });
  try {
    const course = loadCourseFile(COURSE_FILE);
    const { exercises, verbTables, stories } = await loadLiveContent(client, course, CONTENT_DIR);
    console.log(
      `Exercises added ${exercises.added}, approved drafts ${exercises.approvedDrafts}, restored ${exercises.restored}, ` +
        `retired ${exercises.retired}, reordered ${exercises.reordered}, kept ${exercises.kept}, ` +
        `conflicts ${exercises.conflicts.length}, warnings ${exercises.warnings.length}.`,
    );
    console.log(
      `Verb tables added ${verbTables.added}, approved drafts ${verbTables.approvedDrafts}, updated ${verbTables.updated}, ` +
        `kept ${verbTables.kept}, conflicts ${verbTables.conflicts.length}, warnings ${verbTables.warnings.length}.`,
    );
    console.log(
      `Stories added ${stories.added}, restored ${stories.restored}, retired ${stories.retired}, kept ${stories.kept}, ` +
        `conflicts ${stories.conflicts.length}, warnings ${stories.warnings.length}.`,
    );
    for (const line of [...exercises.conflicts, ...verbTables.conflicts, ...stories.conflicts])
      console.log(`  conflict: ${line}`);
    for (const line of [...exercises.warnings, ...verbTables.warnings, ...stories.warnings])
      console.log(`  warning: ${line}`);
    console.log(`Superseded drafts deleted ${exercises.supersededDrafts}.`);
  } finally {
    await client.$disconnect();
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
