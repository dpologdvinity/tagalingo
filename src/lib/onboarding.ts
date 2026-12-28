/**
 * First-run onboarding choices. The reason a learner gives is stored on `User.learningReason` and only
 * shapes copy (the welcome line); it never changes what they can do. The goal choices are the daily
 * goal presets in `lib/game/goals`, so onboarding and settings can't drift apart.
 */
import { DAILY_GOALS } from "@/lib/game/goals";

export const LEARNING_REASONS = [
  {
    id: "family",
    label: "Family or heritage",
    welcome: "Learning for family is a gift. Let’s get you talking with them.",
  },
  { id: "travel", label: "Travel", welcome: "Salamat for choosing Tagalog. Let’s get you ready for the trip." },
  {
    id: "partner",
    label: "A partner or friends",
    welcome: "Learning for someone you love. Let’s start with the words that matter.",
  },
  { id: "culture", label: "Culture and curiosity", welcome: "Curiosity is the best teacher. Tara, let’s explore." },
  { id: "work", label: "Work", welcome: "Let’s build the Tagalog you can use on the job." },
  { id: "other", label: "Something else", welcome: "Whatever your reason, we’re glad you’re here." },
] as const;

export type LearningReason = (typeof LEARNING_REASONS)[number]["id"];

export const LEARNING_REASON_IDS = LEARNING_REASONS.map((r) => r.id) as [LearningReason, ...LearningReason[]];

/** How the learner wants to start: from Unit 1, or by finding their level. */
export type StartChoice = "new" | "placement";

/** The goal presets offered at onboarding: the same four as in settings, in order. */
export const ONBOARDING_GOALS = DAILY_GOALS;

/** The goal a learner who skips onboarding keeps (the schema default). */
export const DEFAULT_DAILY_GOAL_XP = 20;

/** The welcome line for a stored reason, or a general one for none or an unknown value. */
export function welcomeFor(reason: string | null | undefined): string {
  return LEARNING_REASONS.find((r) => r.id === reason)?.welcome ?? "Welcome to Tagalingo. Let’s learn some Tagalog.";
}
