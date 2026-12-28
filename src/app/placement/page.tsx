/** The placement test: an adaptive set of questions that opens the units the learner already knows. */
import type { Metadata } from "next";
import { TestPlayer } from "@/components/player/test-player";
import { placementQuestionCap } from "@/server/assessment";
import { requireUser } from "@/server/session";

export const metadata: Metadata = { title: "Find my level" };

export default async function PlacementPage() {
  await requireUser();
  const cap = await placementQuestionCap();
  return (
    <TestPlayer
      request={{ kind: "placement" }}
      intro={{
        heading: "Find my level",
        points: [
          `Up to ${cap} questions, starting easy and getting harder as you get them right. It stops sooner once we know your level.`,
          "No hearts to lose, and no XP or gems for this one.",
          "Not sure? Tap “I don’t know” instead of guessing; it helps us place you better.",
          "We’ll open the units you already know. You can still replay any lesson.",
        ],
        cta: "Start the test",
      }}
    />
  );
}
