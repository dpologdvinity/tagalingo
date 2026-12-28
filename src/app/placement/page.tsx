/** The placement test: an adaptive set of questions that opens the units the learner already knows. */
import type { Metadata } from "next";
import { TestPlayer } from "@/components/player/test-player";
import { PLACEMENT_LENGTH } from "@/lib/game/assessment";
import { requireUser } from "@/server/session";

export const metadata: Metadata = { title: "Find my level" };

export default async function PlacementPage() {
  await requireUser();
  return (
    <TestPlayer
      request={{ kind: "placement" }}
      intro={{
        heading: "Find my level",
        points: [
          `${PLACEMENT_LENGTH} questions, starting easy and getting harder as you get them right.`,
          "No hearts to lose, and no XP or gems for this one.",
          "Not sure? Tap “I don’t know” instead of guessing; it helps us place you better.",
          "We’ll open the units you already know. You can still replay any lesson.",
        ],
        cta: "Start the test",
      }}
    />
  );
}
