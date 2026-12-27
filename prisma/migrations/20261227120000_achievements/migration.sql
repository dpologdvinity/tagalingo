-- AlterEnum
ALTER TYPE "GemReason" ADD VALUE 'ACHIEVEMENT';

-- AlterTable
ALTER TABLE "User" ADD COLUMN     "soundEffects" BOOLEAN NOT NULL DEFAULT true;

-- CreateTable
CREATE TABLE "AchievementUnlock" (
    "userId" TEXT NOT NULL,
    "achievementKey" TEXT NOT NULL,
    "tier" INTEGER NOT NULL,
    "unlockedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AchievementUnlock_pkey" PRIMARY KEY ("userId","achievementKey","tier")
);

-- AddForeignKey
ALTER TABLE "AchievementUnlock" ADD CONSTRAINT "AchievementUnlock_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

