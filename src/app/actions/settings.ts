"use server";
/** Profile settings: display name, username, profile privacy, daily XP goal, timezone, sound effects, colour theme. */
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { db } from "@/lib/db";
import { DAILY_GOALS } from "@/lib/game/goals";
import { THEMES } from "@/lib/theme";
import { containsBlocked } from "@/lib/social/blocklist";
import { stampGoalIfReached } from "@/server/activity";
import { lockLearner } from "@/server/lock";
import { checkUsernameChange, isUsernameTaken, USERNAME_TAKEN } from "@/server/social";
import { getCurrentUser } from "@/server/session";

export type SettingsState = { ok?: boolean; error?: string } | undefined;

const schema = z.object({
  name: z.string().trim().min(1, "Your name can’t be empty.").max(40, "Keep your name under 40 characters."),
  // Validated further by `checkUsernameChange`, which needs the learner's current handle and rate limit.
  username: z.string().max(40).optional(),
  // A checkbox: "on" when ticked, absent from the form data when not.
  profilePrivate: z
    .string()
    .optional()
    .transform((v) => v === "on"),
  dailyGoalXp: z.coerce.number().refine((n) => DAILY_GOALS.some((g) => g.xp === n), "Pick one of the goals."),
  timezone: z.string().refine((tz) => {
    try {
      new Intl.DateTimeFormat("en", { timeZone: tz });
      return true;
    } catch {
      return false;
    }
  }, "Pick a valid timezone."),
  theme: z.enum(THEMES, "Pick a theme."),
  // A checkbox: "on" when ticked, absent from the form data when not.
  soundEffects: z
    .string()
    .optional()
    .transform((v) => v === "on"),
});

export async function updateSettingsAction(_: SettingsState, form: FormData): Promise<SettingsState> {
  const user = await getCurrentUser();
  if (!user) return { error: "Your session has ended. Log in again." };
  const parsed = schema.safeParse(Object.fromEntries(form));
  if (!parsed.success) return { error: parsed.error.issues[0].message };
  // The abuse check runs only on a name the learner just changed, so an old name never blocks other settings.
  if (parsed.data.name !== user.name && containsBlocked(parsed.data.name))
    return { error: "That name isn’t allowed. Please pick another." };
  const { username: typed, ...rest } = parsed.data;
  let username: string | undefined;
  // A learner who somehow has no handle yet may leave the box empty; anyone else must keep a valid one.
  if (typed !== undefined && !(user.username === null && typed.trim() === "")) {
    const checked = await checkUsernameChange(user.id, user.username, typed);
    if (!checked.ok) return { error: checked.error };
    username = checked.username;
  }
  try {
    // Under the learner lock, so a goal lowered below today's XP stamps today as a goal day (friend streaks and the
    // monthly challenge read the stamp) without racing a lesson completing at the same time.
    await db.$transaction(async (tx) => {
      await lockLearner(tx, user.id);
      const saved = await tx.user.update({ where: { id: user.id }, data: { ...rest, username } });
      await stampGoalIfReached(tx, saved, new Date());
    });
  } catch (e) {
    // Someone took the handle between the form and the save: the unique index decides.
    if (isUsernameTaken(e)) return { error: USERNAME_TAKEN };
    throw e;
  }
  revalidatePath("/", "layout");
  return { ok: true };
}
