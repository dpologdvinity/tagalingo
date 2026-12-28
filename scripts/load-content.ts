/** Load the reviewed course into an existing or newly migrated Postgres database. */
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
    const { exercises, verbTables } = await loadLiveContent(client, course, CONTENT_DIR);
    for (const [name, counts] of [
      ["Exercises", exercises],
      ["Verb tables", verbTables],
    ] as const) {
      console.log(
        `${name} added ${counts.added}, approved drafts ${counts.approvedDrafts}, kept ${counts.kept}, conflicts ${counts.conflicts.length}.`,
      );
      for (const conflict of counts.conflicts) console.log(`  ${conflict}`);
    }
    console.log(`Superseded drafts deleted ${exercises.supersededDrafts}.`);
  } finally {
    await client.$disconnect();
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
