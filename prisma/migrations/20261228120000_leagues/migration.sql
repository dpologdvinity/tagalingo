-- CreateEnum
CREATE TYPE "LeagueOutcome" AS ENUM ('promoted', 'stayed', 'demoted');

-- AlterEnum
ALTER TYPE "GemReason" ADD VALUE 'LEAGUE';

-- AlterTable
ALTER TABLE "User" ADD COLUMN     "leagueTier" INTEGER NOT NULL DEFAULT 0;

-- CreateTable
CREATE TABLE "LeagueCohort" (
    "id" TEXT NOT NULL,
    "week" TEXT NOT NULL,
    "tier" INTEGER NOT NULL,
    "size" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "settledAt" TIMESTAMP(3),

    CONSTRAINT "LeagueCohort_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LeagueMembership" (
    "userId" TEXT NOT NULL,
    "week" TEXT NOT NULL,
    "tier" INTEGER NOT NULL,
    "cohortId" TEXT NOT NULL,
    "joinedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "LeagueMembership_pkey" PRIMARY KEY ("userId","week")
);

-- CreateTable
CREATE TABLE "LeagueResult" (
    "userId" TEXT NOT NULL,
    "week" TEXT NOT NULL,
    "cohortId" TEXT NOT NULL,
    "fromTier" INTEGER NOT NULL,
    "toTier" INTEGER NOT NULL,
    "rank" INTEGER NOT NULL,
    "cohortSize" INTEGER NOT NULL,
    "xp" INTEGER NOT NULL,
    "outcome" "LeagueOutcome" NOT NULL,
    "gems" INTEGER NOT NULL DEFAULT 0,
    "settledAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "seenAt" TIMESTAMP(3),

    CONSTRAINT "LeagueResult_pkey" PRIMARY KEY ("userId","week")
);

-- CreateIndex
CREATE INDEX "LeagueCohort_week_tier_size_idx" ON "LeagueCohort"("week", "tier", "size");

-- CreateIndex
CREATE INDEX "LeagueCohort_settledAt_week_idx" ON "LeagueCohort"("settledAt", "week");

-- CreateIndex
CREATE INDEX "LeagueMembership_cohortId_idx" ON "LeagueMembership"("cohortId");

-- CreateIndex
CREATE INDEX "LeagueResult_cohortId_idx" ON "LeagueResult"("cohortId");

-- CreateIndex
CREATE INDEX "LeagueResult_userId_seenAt_idx" ON "LeagueResult"("userId", "seenAt");

-- AddForeignKey
ALTER TABLE "LeagueMembership" ADD CONSTRAINT "LeagueMembership_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LeagueMembership" ADD CONSTRAINT "LeagueMembership_cohortId_fkey" FOREIGN KEY ("cohortId") REFERENCES "LeagueCohort"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LeagueResult" ADD CONSTRAINT "LeagueResult_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LeagueResult" ADD CONSTRAINT "LeagueResult_cohortId_fkey" FOREIGN KEY ("cohortId") REFERENCES "LeagueCohort"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- A cohort never holds more than 30 learners, whatever the application does (see COHORT_SIZE).
ALTER TABLE "LeagueCohort" ADD CONSTRAINT "LeagueCohort_size_check" CHECK ("size" >= 0 AND "size" <= 30);
