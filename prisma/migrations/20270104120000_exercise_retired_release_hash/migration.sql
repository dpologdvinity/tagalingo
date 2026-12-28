-- content:load retires shipped exercises that a later release edited or removed, and updates edited verb
-- tables in place. A row belongs to the release while its content matches `releasedHash`; see
-- src/lib/content/released.ts, whose fingerprint expressions these backfills repeat exactly.

-- Fail fast instead of queueing behind a long read (and blocking app reads behind this migration).
SET lock_timeout = '10s';

-- AlterEnum (the new value is not used in this migration, so it can share the transaction)
ALTER TYPE "ExerciseStatus" ADD VALUE 'RETIRED';

-- AlterTable (nullable, no default: a catalogue-only change, no table rewrite)
ALTER TABLE "Exercise" ADD COLUMN     "releasedHash" TEXT;

-- AlterTable
ALTER TABLE "VerbTable" ADD COLUMN     "releasedHash" TEXT;

-- Backfill: until now only content:load and the seed approved rows without a reviewer; a Studio approval
-- or edit always records one. So an approved row with no reviewer came from the shipped files, and an
-- approved row with one is left unowned (kept and reported by content:load, never retired).
UPDATE "Exercise" SET "releasedHash" = md5("type"::text || ' ' || "payload"::text)
WHERE "status" = 'APPROVED' AND "reviewedById" IS NULL;

UPDATE "VerbTable" SET "releasedHash" = md5("en" || ' ' || "forms"::text)
WHERE "status" = 'APPROVED' AND "reviewedById" IS NULL;
