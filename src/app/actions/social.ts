"use server";
/**
 * Friends server actions: follow or unfollow a learner, and report a profile. The rules, rate limits and
 * privacy checks live in `server/social`; these only authenticate the caller and refresh the pages.
 */
import { revalidatePath } from "next/cache";
import { normalizeUsername } from "@/lib/social/username";
import { followUser, reportProfile, unfollowUser, type FollowOutcome, type ReportOutcome } from "@/server/social";
import { getCurrentUser } from "@/server/session";

const SIGNED_OUT = "Your session has ended. Log in again.";

/** Follow (`follow` true) or unfollow `username` as the signed-in learner. */
export async function setFollowAction(username: string, follow: boolean): Promise<FollowOutcome> {
  const user = await getCurrentUser();
  if (!user) return { ok: false, error: SIGNED_OUT };
  // Server actions take whatever a client sends, so check the types the signature only promises.
  if (typeof username !== "string" || typeof follow !== "boolean") return { ok: false, error: "Something went wrong." };
  const outcome = follow ? await followUser(user.id, username) : await unfollowUser(user.id, username);
  // Only that profile's counts must refresh. Revalidating the whole layout would also re-render the page
  // the click came from, and a re-rendered search page spends another search token.
  if (outcome.ok) revalidatePath(`/u/${normalizeUsername(username)}`);
  return outcome;
}

export type ReportState = ReportOutcome | undefined;

/** The profile report form: a `username` and a `reason` from `REPORT_REASONS`. */
export async function reportProfileAction(_: ReportState, form: FormData): Promise<ReportState> {
  const user = await getCurrentUser();
  if (!user) return { ok: false, error: SIGNED_OUT };
  return reportProfile(user.id, String(form.get("username") ?? ""), String(form.get("reason") ?? ""));
}
