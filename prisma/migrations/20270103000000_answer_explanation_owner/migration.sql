-- Cached explanations now belong to the learner they were written for. Rows written before this have no
-- owner, and the cache can always be rebuilt, so they are dropped rather than kept unowned.
DELETE FROM "AnswerExplanation";

-- AlterTable
ALTER TABLE "AnswerExplanation" ADD COLUMN     "userId" TEXT NOT NULL;

-- CreateIndex
CREATE INDEX "AnswerExplanation_userId_idx" ON "AnswerExplanation"("userId");

-- CreateIndex
CREATE INDEX "AnswerExplanation_updatedAt_idx" ON "AnswerExplanation"("updatedAt");

-- AddForeignKey
ALTER TABLE "AnswerExplanation" ADD CONSTRAINT "AnswerExplanation_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

