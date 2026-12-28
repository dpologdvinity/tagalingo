"use server";
/**
 * First-run onboarding: save the learner's reason and daily goal and stamp `onboardedAt`, then say where
 * to go next (Unit 1's first lesson, or the placement test). "Skip for now" saves the defaults. It
 * only ever applies once: a learner who is already onboarded is sent to the path unchanged.
 */
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { db } from "@/lib/db";
import { DAILY_GOALS } from "@/lib/game/goals";
import { LEARNING_REASON_IDS } from "@/lib/onboarding";
import { getCurrentUser } from "@/server/session";
import type { ActionResult } from "./lesson";

const choices = z.object({
  reason: z.enum(LEARNING_REASON_IDS).nullable(),
  dailyGoalXp: z.number().refine((n) => DAILY_GOALS.some((g) => g.xp === n), "Pick one of the goals."),
  start: z.enum(["new", "placement"]),
});

export type OnboardingChoices = z.infer<typeof choices>;

/** Where onboarding sends the learner: a path, relative to the site. */
export type OnboardingNext = { href: string };

/** The first lesson of the course, or null while no course is loaded. */
async function firstLessonId(): Promise<string | null> {
  const lesson = await db.lesson.findFirst({
    orderBy: [{ skill: { unit: { order: "asc" } } }, { skill: { order: "asc" } }, { order: "asc" }],
    select: { id: true },
  });
  return lesson?.id ?? null;
}

export async function completeOnboardingAction(input: unknown): Promise<ActionResult<OnboardingNext>> {
  const user = await getCurrentUser();
  if (!user) return { ok: false, code: "not_found", message: "Your session has ended. Log in again." };
  const parsed = choices.safeParse(input);
  if (!parsed.success) return { ok: false, code: "invalid", message: "Check your choices and try again." };
  if (user.onboardedAt) return { ok: true, data: { href: "/learn" } };
  const { reason, dailyGoalXp, start } = parsed.data;
  // `onboardedAt: null` in the filter keeps two racing submits from both writing.
  await db.user.updateMany({
    where: { id: user.id, onboardedAt: null },
    data: { onboardedAt: new Date(), learningReason: reason, dailyGoalXp },
  });
  revalidatePath("/", "layout");
  if (start === "placement") return { ok: true, data: { href: "/placement" } };
  const lessonId = await firstLessonId();
  return { ok: true, data: { href: lessonId ? `/lesson/${lessonId}` : "/learn" } };
}

/** "Skip for now": keep every default and go to the path. */
export async function skipOnboardingAction(): Promise<ActionResult<OnboardingNext>> {
  const user = await getCurrentUser();
  if (!user) return { ok: false, code: "not_found", message: "Your session has ended. Log in again." };
  await db.user.updateMany({ where: { id: user.id, onboardedAt: null }, data: { onboardedAt: new Date() } });
  revalidatePath("/", "layout");
  return { ok: true, data: { href: "/learn" } };
}
