/** XP awarded for finishing a lesson, a practice session or a story, with a breakdown for the results screen. */

export const XP_RULES = { base: 10, perfect: 5, firstTime: 5 } as const;

export type XpAward = { total: number; breakdown: { label: string; amount: number }[] };

export function xpForLesson(input: { mistakes: number; firstCompletion: boolean }): XpAward {
  const breakdown: XpAward["breakdown"] = [{ label: "Lesson complete", amount: XP_RULES.base }];
  if (input.mistakes === 0) breakdown.push({ label: "Perfect lesson", amount: XP_RULES.perfect });
  if (input.firstCompletion) breakdown.push({ label: "First time", amount: XP_RULES.firstTime });
  return { total: breakdown.reduce((sum, b) => sum + b.amount, 0), breakdown };
}

export const PRACTICE_XP = { base: 5, perfect: 5 } as const;

/** XP for a practice session (reviewing finished skills). Practice also restores one heart. */
export function xpForPractice(input: { mistakes: number }): XpAward {
  const breakdown: XpAward["breakdown"] = [{ label: "Practice complete", amount: PRACTICE_XP.base }];
  if (input.mistakes === 0) breakdown.push({ label: "Perfect practice", amount: PRACTICE_XP.perfect });
  return { total: breakdown.reduce((sum, b) => sum + b.amount, 0), breakdown };
}

/**
 * XP for finishing a story. A first read is about as much work as a first-time lesson (a dozen lines and four
 * to six questions), so it pays what one pays: the lesson base, the first-time bonus, and the perfect bonus when
 * every question was right on the first try. A replay is review with remembered answers, so it pays the
 * practice base and no perfect bonus: it still counts for the streak and the daily goal, without making a
 * known story the cheapest XP in the app.
 */
export const STORY_XP = {
  base: XP_RULES.base,
  perfect: XP_RULES.perfect,
  firstTime: XP_RULES.firstTime,
  replay: PRACTICE_XP.base,
} as const;

export function xpForStory(input: { mistakes: number; firstCompletion: boolean }): XpAward {
  if (!input.firstCompletion)
    return { total: STORY_XP.replay, breakdown: [{ label: "Story replay", amount: STORY_XP.replay }] };
  const breakdown: XpAward["breakdown"] = [{ label: "Story complete", amount: STORY_XP.base }];
  if (input.mistakes === 0) breakdown.push({ label: "No mistakes", amount: STORY_XP.perfect });
  breakdown.push({ label: "First read", amount: STORY_XP.firstTime });
  return { total: breakdown.reduce((sum, b) => sum + b.amount, 0), breakdown };
}
