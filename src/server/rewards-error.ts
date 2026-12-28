/**
 * The error quests and the shop throw for refusals a learner can understand and act on. The message
 * is learner-facing copy; actions return it as is and map every other error to a generic one.
 */
export type RewardsErrorCode =
  | "not_today"
  | "not_complete"
  | "already_claimed"
  | "not_enough_gems"
  | "max_freezes"
  | "hearts_full"
  | "boost_running"
  | "invalid";

export class RewardsError extends Error {
  constructor(
    readonly code: RewardsErrorCode,
    message: string,
  ) {
    super(message);
    this.name = "RewardsError";
  }
}
