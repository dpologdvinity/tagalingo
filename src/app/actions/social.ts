"use server";
/**
 * Friends server actions: follow or unfollow a learner, and report a profile. The rules, rate limits and
 * privacy checks live in `server/social`; these only authenticate the caller and refresh the pages.
 */
import { revalidatePath } from "next/cache";
import { followUser, reportProfile, unfollowUser, type FollowOutcome, type ReportOutcome } from "@/server/social";
import { getCurrentUser } from "@/server/session";

const SIGNED_OUT = "Your session has ended. Log in again.";

/** Follow (`follow` true) or unfollow `username` as the signed-in learner. */
export async function setFollowAction(username: string, follow: boolean): Promise<FollowOutcome> {
  const user = await getCurrentUser();
  if (!user) return { ok: false, error: SIGNED_OUT };
  const outcome = follow ? await followUser(user.id, username) : await unfollowUser(user.id, username);
  // Counts, lists, the friends board and the feed all change with the graph, and a new Friendly tier changes gems.
  if (outcome.ok) revalidatePath("/", "layout");
  return outcome;
}

export type ReportState = ReportOutcome | undefined;

/** The profile report form: a `username` and a `reason` from `REPORT_REASONS`. */
export async function reportProfileAction(_: ReportState, form: FormData): Promise<ReportState> {
  const user = await getCurrentUser();
  if (!user) return { ok: false, error: SIGNED_OUT };
  return reportProfile(user.id, String(form.get("username") ?? ""), String(form.get("reason") ?? ""));
}
