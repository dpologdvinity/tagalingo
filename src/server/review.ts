import "server-only";
import { db } from "@/lib/db";
import { dueReviewIds, type ReviewAnswer } from "@/lib/game/review";

/** Use existing answer history so learners can review lessons they finished before this feature. */
export async function getDueReviewIds(userId: string, now = new Date()): Promise<string[]> {
  // Speaking skips can satisfy a session without measuring recall. Keep this review usable
  // without a microphone by selecting from the other exercise types.
  const answers = await db.$queryRaw<ReviewAnswer[]>`
    WITH first_answers AS (
      SELECT DISTINCT ON (a."exerciseId", a."attemptId")
        a.id, a."exerciseId", a.correct, a."createdAt" AS "answeredAt"
      FROM "LessonAttempt" attempt
      JOIN "AttemptAnswer" a ON a."attemptId" = attempt.id
      JOIN "Exercise" e ON e.id = a."exerciseId"
      JOIN "LessonProgress" progress ON progress."lessonId" = e."lessonId" AND progress."userId" = attempt."userId"
      WHERE attempt."userId" = ${userId} AND attempt.status = 'COMPLETED' AND attempt.kind IN ('LESSON', 'PRACTICE')
        AND e.status = 'APPROVED' AND e.type <> 'speak' AND a."createdAt" <= ${now}
      ORDER BY a."exerciseId", a."attemptId", a."createdAt", a.id
    )
    SELECT DISTINCT ON ("exerciseId") "exerciseId", correct, "answeredAt"
    FROM first_answers
    ORDER BY "exerciseId", "answeredAt" DESC, id DESC
  `;
  return dueReviewIds(answers, now);
}
