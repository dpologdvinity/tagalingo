-- AlterEnum
ALTER TYPE "GemReason" ADD VALUE 'XP_BOOST';

-- AlterTable
ALTER TABLE "User" ADD COLUMN     "xpBoostUntil" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "XpBoostGrant" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "sourceKey" TEXT NOT NULL,
    "minutes" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "XpBoostGrant_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ChallengeRound" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "startedAt" TIMESTAMP(3) NOT NULL,
    "durationMs" INTEGER NOT NULL,
    "finishedAt" TIMESTAMP(3),
    "score" INTEGER,
    "xpAwarded" INTEGER NOT NULL DEFAULT 0,
    "xpBonus" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "ChallengeRound_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "XpBoostGrant_userId_sourceKey_key" ON "XpBoostGrant"("userId", "sourceKey");

-- CreateIndex
CREATE INDEX "ChallengeRound_userId_score_idx" ON "ChallengeRound"("userId", "score");

-- AddForeignKey
ALTER TABLE "XpBoostGrant" ADD CONSTRAINT "XpBoostGrant_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ChallengeRound" ADD CONSTRAINT "ChallengeRound_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

