-- AlterTable
ALTER TABLE "AttemptAnswer" ADD COLUMN     "feedback" JSONB,
ADD COLUMN     "requestId" TEXT;

-- AlterTable
ALTER TABLE "LessonAttempt" ADD COLUMN     "result" JSONB;

-- CreateIndex
CREATE UNIQUE INDEX "AttemptAnswer_attemptId_requestId_key" ON "AttemptAnswer"("attemptId", "requestId");

