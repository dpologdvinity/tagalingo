-- Stories: short Tagalog dialogues with comprehension questions (content/<lang>/stories/*.json), their versions
-- (content:load retires an edited version instead of rewriting it), and each learner's reads and progress.

-- Fail fast instead of queueing behind a long read (the foreign keys lock User, Course and Unit briefly).
SET lock_timeout = '10s';
-- CreateTable
CREATE TABLE "Story" (
    "id" TEXT NOT NULL,
    "courseId" TEXT NOT NULL,
    "unitId" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "order" INTEGER NOT NULL,
    "title" TEXT NOT NULL,
    "titleEn" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Story_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "StoryVersion" (
    "id" TEXT NOT NULL,
    "storyId" TEXT NOT NULL,
    "payload" JSONB NOT NULL,
    "status" "ExerciseStatus" NOT NULL DEFAULT 'APPROVED',
    "reviewNote" TEXT,
    "releasedHash" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "StoryVersion_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "StoryProgress" (
    "userId" TEXT NOT NULL,
    "storyId" TEXT NOT NULL,
    "firstCompletedAt" TIMESTAMP(3) NOT NULL,
    "lastCompletedAt" TIMESTAMP(3) NOT NULL,
    "timesCompleted" INTEGER NOT NULL DEFAULT 1,
    "bestCorrect" INTEGER NOT NULL,
    "bestTotal" INTEGER NOT NULL,
    "xpAwarded" INTEGER NOT NULL,

    CONSTRAINT "StoryProgress_pkey" PRIMARY KEY ("userId","storyId")
);

-- CreateTable
CREATE TABLE "StoryAttempt" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "versionId" TEXT NOT NULL,
    "status" "AttemptStatus" NOT NULL DEFAULT 'IN_PROGRESS',
    "mistakes" INTEGER NOT NULL DEFAULT 0,
    "xpAwarded" INTEGER NOT NULL DEFAULT 0,
    "result" JSONB,
    "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "completedAt" TIMESTAMP(3),

    CONSTRAINT "StoryAttempt_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "StoryAnswer" (
    "id" TEXT NOT NULL,
    "attemptId" TEXT NOT NULL,
    "step" INTEGER NOT NULL,
    "answer" JSONB NOT NULL,
    "correct" BOOLEAN NOT NULL,
    "requestId" TEXT,
    "feedback" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "StoryAnswer_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Story_unitId_order_idx" ON "Story"("unitId", "order");

-- CreateIndex
CREATE UNIQUE INDEX "Story_courseId_slug_key" ON "Story"("courseId", "slug");

-- CreateIndex
CREATE INDEX "StoryVersion_storyId_status_idx" ON "StoryVersion"("storyId", "status");

-- CreateIndex
CREATE INDEX "StoryAttempt_userId_completedAt_idx" ON "StoryAttempt"("userId", "completedAt");

-- CreateIndex
CREATE INDEX "StoryAnswer_attemptId_step_idx" ON "StoryAnswer"("attemptId", "step");

-- CreateIndex
CREATE UNIQUE INDEX "StoryAnswer_attemptId_requestId_key" ON "StoryAnswer"("attemptId", "requestId");

-- AddForeignKey
ALTER TABLE "Story" ADD CONSTRAINT "Story_courseId_fkey" FOREIGN KEY ("courseId") REFERENCES "Course"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Story" ADD CONSTRAINT "Story_unitId_fkey" FOREIGN KEY ("unitId") REFERENCES "Unit"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StoryVersion" ADD CONSTRAINT "StoryVersion_storyId_fkey" FOREIGN KEY ("storyId") REFERENCES "Story"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StoryProgress" ADD CONSTRAINT "StoryProgress_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StoryProgress" ADD CONSTRAINT "StoryProgress_storyId_fkey" FOREIGN KEY ("storyId") REFERENCES "Story"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StoryAttempt" ADD CONSTRAINT "StoryAttempt_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StoryAttempt" ADD CONSTRAINT "StoryAttempt_versionId_fkey" FOREIGN KEY ("versionId") REFERENCES "StoryVersion"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StoryAnswer" ADD CONSTRAINT "StoryAnswer_attemptId_fkey" FOREIGN KEY ("attemptId") REFERENCES "StoryAttempt"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- At most one served (APPROVED) version per story. Prisma cannot express a partial unique index, so it is only
-- here; content:load retires the old version before it adds the new one.
CREATE UNIQUE INDEX "StoryVersion_storyId_approved_key" ON "StoryVersion"("storyId") WHERE "status" = 'APPROVED';
