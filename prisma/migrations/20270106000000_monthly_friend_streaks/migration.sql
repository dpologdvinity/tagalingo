-- CreateEnum
CREATE TYPE "FriendStreakStatus" AS ENUM ('PENDING', 'ACTIVE');

-- AlterEnum
ALTER TYPE "GemReason" ADD VALUE 'MONTHLY_CHALLENGE';

-- AlterTable
ALTER TABLE "DailyActivity" ADD COLUMN     "goalMet" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE "MonthlyBadge" (
    "userId" TEXT NOT NULL,
    "month" TEXT NOT NULL,
    "challengeKey" TEXT NOT NULL,
    "earnedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "MonthlyBadge_pkey" PRIMARY KEY ("userId","month")
);

-- CreateTable
CREATE TABLE "FriendStreak" (
    "id" TEXT NOT NULL,
    "userAId" TEXT NOT NULL,
    "userBId" TEXT NOT NULL,
    "invitedById" TEXT NOT NULL,
    "status" "FriendStreakStatus" NOT NULL DEFAULT 'PENDING',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "acceptedAt" TIMESTAMP(3),
    "startDay" TEXT,
    "length" INTEGER NOT NULL DEFAULT 0,
    "lastDay" TEXT,

    CONSTRAINT "FriendStreak_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "FriendStreak_userBId_idx" ON "FriendStreak"("userBId");

-- CreateIndex
CREATE UNIQUE INDEX "FriendStreak_userAId_userBId_key" ON "FriendStreak"("userAId", "userBId");

-- AddForeignKey
ALTER TABLE "MonthlyBadge" ADD CONSTRAINT "MonthlyBadge_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FriendStreak" ADD CONSTRAINT "FriendStreak_userAId_fkey" FOREIGN KEY ("userAId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FriendStreak" ADD CONSTRAINT "FriendStreak_userBId_fkey" FOREIGN KEY ("userBId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- Existing days are judged against the goal each learner has now: the best record there is of a past day.
UPDATE "DailyActivity" d SET "goalMet" = true FROM "User" u WHERE d."userId" = u.id AND d.xp >= u."dailyGoalXp";

-- Prisma can't express CHECK constraints: a pair is stored once, in id order; the inviter is one of the
-- pair; and a streak never counts below zero. The order is byte order (COLLATE "C"), the order the app's
-- string comparison uses, whatever the database's default collation.
ALTER TABLE "FriendStreak" ADD CONSTRAINT "FriendStreak_pair_ordered" CHECK ("userAId" COLLATE "C" < "userBId" COLLATE "C");
ALTER TABLE "FriendStreak" ADD CONSTRAINT "FriendStreak_inviter_in_pair" CHECK ("invitedById" IN ("userAId", "userBId"));
ALTER TABLE "FriendStreak" ADD CONSTRAINT "FriendStreak_length_nonnegative" CHECK ("length" >= 0);
