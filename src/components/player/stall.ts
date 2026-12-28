/**
 * Guard for abandoning a stalled server action. The player abandons it with a same-page navigation, which
 * Next lets preempt any navigation still in flight. If the learner has already started leaving (Quit),
 * that would cancel their navigation and put them back in the lesson, so it must do nothing then.
 */
export function abandonUnlessLeaving(leaving: { current: boolean }, abandon: () => void): void {
  if (!leaving.current) abandon();
}
