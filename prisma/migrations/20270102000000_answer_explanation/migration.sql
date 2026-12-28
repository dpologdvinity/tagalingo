-- CreateTable
CREATE TABLE "AnswerExplanation" (
    "exerciseId" TEXT NOT NULL,
    "answerHash" TEXT NOT NULL,
    "factsHash" TEXT NOT NULL,
    "text" TEXT NOT NULL,
    "model" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AnswerExplanation_pkey" PRIMARY KEY ("exerciseId","answerHash")
);

-- AddForeignKey
ALTER TABLE "AnswerExplanation" ADD CONSTRAINT "AnswerExplanation_exerciseId_fkey" FOREIGN KEY ("exerciseId") REFERENCES "Exercise"("id") ON DELETE CASCADE ON UPDATE CASCADE;

