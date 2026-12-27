"use server";
/**
 * League server action: dismissing the result card that follows a settled week.
 */
import { revalidatePath } from "next/cache";
import { markLeagueResultsSeen } from "@/server/league";
import { getCurrentUser } from "@/server/session";

/** Mark the signed-in learner's pending league results as seen so the card does not return. */
export async function dismissLeagueResultAction(): Promise<void> {
  const user = await getCurrentUser();
  if (!user) return;
  await markLeagueResultsSeen(user.id);
  revalidatePath("/", "layout");
}
