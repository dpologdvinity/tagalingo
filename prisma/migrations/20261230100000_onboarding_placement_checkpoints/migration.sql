-- CreateEnum
CREATE TYPE "LessonSource" AS ENUM ('PLAYED', 'PLACEMENT');

-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "AttemptKind" ADD VALUE 'PLACEMENT';
ALTER TYPE "AttemptKind" ADD VALUE 'CHECKPOINT';
ALTER TYPE "AttemptKind" ADD VALUE 'TESTOUT';

-- AlterEnum
ALTER TYPE "GemReason" ADD VALUE 'CHECKPOINT';

-- AlterTable
ALTER TABLE "LessonAttempt" ADD COLUMN     "passed" BOOLEAN,
ADD COLUMN     "placedUnits" INTEGER;

-- AlterTable
ALTER TABLE "LessonProgress" ADD COLUMN     "source" "LessonSource" NOT NULL DEFAULT 'PLAYED';

-- AlterTable
ALTER TABLE "User" ADD COLUMN     "learningReason" TEXT,
ADD COLUMN     "onboardedAt" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "UnitCrown" (
    "userId" TEXT NOT NULL,
    "unitId" TEXT NOT NULL,
    "crownedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "UnitCrown_pkey" PRIMARY KEY ("userId","unitId")
);

-- AddForeignKey
ALTER TABLE "UnitCrown" ADD CONSTRAINT "UnitCrown_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "UnitCrown" ADD CONSTRAINT "UnitCrown_unitId_fkey" FOREIGN KEY ("unitId") REFERENCES "Unit"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- Learners who signed up before onboarding existed skip it.
UPDATE "User" SET "onboardedAt" = "createdAt" WHERE "onboardedAt" IS NULL;
