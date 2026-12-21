const DAY_MS = 24 * 60 * 60 * 1000;

export type ReviewAnswer = { exerciseId: string; correct: boolean; answeredAt: Date };

/** One record per exercise, representing the first answer from its latest completed session. */
export function dueReviewIds(answers: readonly ReviewAnswer[], now: Date): string[] {
  return answers
    .map(({ exerciseId, correct, answeredAt }) => ({
      exerciseId,
      dueAt: answeredAt.getTime() + (correct ? 7 : 1) * DAY_MS,
    }))
    .filter(({ dueAt }) => dueAt <= now.getTime())
    .sort((a, b) => a.dueAt - b.dueAt || a.exerciseId.localeCompare(b.exerciseId))
    .map(({ exerciseId }) => exerciseId);
}
