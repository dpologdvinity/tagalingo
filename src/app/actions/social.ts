"use server";
/**
 * Friends server actions: follow or unfollow a learner, report a profile, and invite, answer or end a friend
 * streak. The rules, rate limits and privacy checks live in `server/social` and `server/friend-streaks`; these
 * only authenticate the caller and refresh the pages.
 */
import { revalidatePath } from "next/cache";
import { normalizeUsername } from "@/lib/social/username";
import {
  endFriendStreak,
  inviteFriendStreak,
  respondToFriendStreak,
  type FriendStreakOutcome,
  type InviteOutcome,
} from "@/server/friend-streaks";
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

const BAD_INPUT = "Something went wrong.";

/** Refresh the friends screen and, when known, the profile the change was made from. */
function refreshFriendStreaks(username?: string) {
  revalidatePath("/friends");
  if (username) revalidatePath(`/u/${normalizeUsername(username)}`);
}

/** Invite `username` to a friend streak (or accept theirs, if they already invited the signed-in learner). */
export async function inviteFriendStreakAction(username: string): Promise<InviteOutcome> {
  const user = await getCurrentUser();
  if (!user) return { ok: false, error: SIGNED_OUT };
  if (typeof username !== "string") return { ok: false, error: BAD_INPUT };
  const outcome = await inviteFriendStreak(user.id, username);
  if (outcome.ok) refreshFriendStreaks(username);
  return outcome;
}

/**
 * Answer, cancel or end a friend streak: `accept` and `decline` answer an invite the learner received; `end`
 * ends a streak or cancels an invite they sent. `username` is the friend's, to refresh their profile page.
 */
export async function friendStreakAction(
  streakId: string,
  action: "accept" | "decline" | "end",
  username?: string,
): Promise<FriendStreakOutcome> {
  const user = await getCurrentUser();
  if (!user) return { ok: false, error: SIGNED_OUT };
  if (typeof streakId !== "string" || !["accept", "decline", "end"].includes(action))
    return { ok: false, error: BAD_INPUT };
  if (username !== undefined && typeof username !== "string") return { ok: false, error: BAD_INPUT };
  const outcome =
    action === "end"
      ? await endFriendStreak(user.id, streakId)
      : await respondToFriendStreak(user.id, streakId, action === "accept");
  if (outcome.ok) refreshFriendStreaks(username);
  return outcome;
}
