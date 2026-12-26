-- CreateEnum
CREATE TYPE "GemReason" AS ENUM ('LESSON', 'PERFECT_LESSON', 'QUEST', 'STREAK_MILESTONE', 'STREAK_FREEZE', 'HEART_REFILL');

-- AlterTable
ALTER TABLE "User" ADD COLUMN     "gems" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "streakBrokenOn" TEXT,
ADD COLUMN     "streakFreezes" INTEGER NOT NULL DEFAULT 0;

-- CreateTable
CREATE TABLE "GemTransaction" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "amount" INTEGER NOT NULL,
    "reason" "GemReason" NOT NULL,
    "sourceKey" TEXT NOT NULL,
    "day" TEXT NOT NULL,
    "balanceAfter" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "GemTransaction_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "StreakFreezeUse" (
    "userId" TEXT NOT NULL,
    "day" TEXT NOT NULL,
    "usedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "StreakFreezeUse_pkey" PRIMARY KEY ("userId","day")
);

-- CreateIndex
CREATE INDEX "GemTransaction_userId_day_idx" ON "GemTransaction"("userId", "day");

-- CreateIndex
CREATE INDEX "GemTransaction_userId_createdAt_idx" ON "GemTransaction"("userId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "GemTransaction_userId_sourceKey_key" ON "GemTransaction"("userId", "sourceKey");

-- AddForeignKey
ALTER TABLE "GemTransaction" ADD CONSTRAINT "GemTransaction_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StreakFreezeUse" ADD CONSTRAINT "StreakFreezeUse_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- Prisma can't express CHECK constraints: the balance and freeze count never go negative, and a
-- ledger row always moves the balance.
ALTER TABLE "User" ADD CONSTRAINT "User_gems_nonnegative" CHECK ("gems" >= 0);
ALTER TABLE "User" ADD CONSTRAINT "User_streakFreezes_nonnegative" CHECK ("streakFreezes" >= 0);
ALTER TABLE "GemTransaction" ADD CONSTRAINT "GemTransaction_amount_nonzero" CHECK ("amount" <> 0);
