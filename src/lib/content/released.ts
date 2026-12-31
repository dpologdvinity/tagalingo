/**
 * Which rows the shipped release owns: exercises, verb tables and story versions.
 *
 * `content:load` fingerprints the content it loads into a row (`releasedHash`). The release owns a row
 * while its content still matches that fingerprint, so a later release may retire the exercise (or update
 * the verb table) when the files edit or drop it. A Studio edit changes the content, so the release stops
 * owning that row and leaves it alone; a Studio approval of a new draft was never fingerprinted at all.
 *
 * The fingerprint is md5 over the stored jsonb text, computed in SQL, so it doesn't depend on how a row
 * was written. The migration that added the columns (`*_exercise_retired_release_hash`) repeats these two
 * expressions for its backfill; keep them identical.
 */
import { Prisma } from "@/generated/prisma/client";

const EXERCISE_HASH = Prisma.sql`md5("type"::text || ' ' || "payload"::text)`;
const VERB_TABLE_HASH = Prisma.sql`md5("en" || ' ' || "forms"::text)`;
const STORY_VERSION_HASH = Prisma.sql`md5("payload"::text)`;

/** Ids of the exercises in these lessons whose content is what a release last loaded into them. */
export async function releasedExerciseIds(tx: Prisma.TransactionClient, lessonIds: string[]): Promise<Set<string>> {
  if (!lessonIds.length) return new Set();
  const rows = await tx.$queryRaw<{ id: string }[]>`
    SELECT id FROM "Exercise" WHERE "lessonId" IN (${Prisma.join(lessonIds)}) AND "releasedHash" = ${EXERCISE_HASH}`;
  return new Set(rows.map(({ id }) => id));
}

/** Fingerprint these exercises as shipped by the release. Returns how many changed (0 on a repeat load). */
export async function markExercisesReleased(tx: Prisma.TransactionClient, ids: string[]): Promise<number> {
  if (!ids.length) return 0;
  return tx.$executeRaw`
    UPDATE "Exercise" SET "releasedHash" = ${EXERCISE_HASH}
    WHERE id IN (${Prisma.join(ids)}) AND "releasedHash" IS DISTINCT FROM ${EXERCISE_HASH}`;
}

/** Ids of the course's verb tables whose `en` and `forms` are what a release last loaded into them. */
export async function releasedVerbTableIds(tx: Prisma.TransactionClient, courseId: string): Promise<Set<string>> {
  const rows = await tx.$queryRaw<{ id: string }[]>`
    SELECT id FROM "VerbTable" WHERE "courseId" = ${courseId} AND "releasedHash" = ${VERB_TABLE_HASH}`;
  return new Set(rows.map(({ id }) => id));
}

/** Fingerprint these verb tables as shipped by the release. Returns how many changed. */
export async function markVerbTablesReleased(tx: Prisma.TransactionClient, ids: string[]): Promise<number> {
  if (!ids.length) return 0;
  return tx.$executeRaw`
    UPDATE "VerbTable" SET "releasedHash" = ${VERB_TABLE_HASH}
    WHERE id IN (${Prisma.join(ids)}) AND "releasedHash" IS DISTINCT FROM ${VERB_TABLE_HASH}`;
}

/** Ids of these stories' versions whose payload is what a release last loaded into them. */
export async function releasedStoryVersionIds(tx: Prisma.TransactionClient, storyIds: string[]): Promise<Set<string>> {
  if (!storyIds.length) return new Set();
  const rows = await tx.$queryRaw<{ id: string }[]>`
    SELECT id FROM "StoryVersion" WHERE "storyId" IN (${Prisma.join(storyIds)}) AND "releasedHash" = ${STORY_VERSION_HASH}`;
  return new Set(rows.map(({ id }) => id));
}

/** Fingerprint these story versions as shipped by the release. Returns how many changed (0 on a repeat load). */
export async function markStoryVersionsReleased(tx: Prisma.TransactionClient, ids: string[]): Promise<number> {
  if (!ids.length) return 0;
  return tx.$executeRaw`
    UPDATE "StoryVersion" SET "releasedHash" = ${STORY_VERSION_HASH}
    WHERE id IN (${Prisma.join(ids)}) AND "releasedHash" IS DISTINCT FROM ${STORY_VERSION_HASH}`;
}
