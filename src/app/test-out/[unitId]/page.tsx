/** "Jump here?": a test over the unit before a locked unit; passing opens everything before it. */
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { TestPlayer } from "@/components/player/test-player";
import { CHECKPOINT_LENGTH, PASS_FRACTION } from "@/lib/game/assessment";
import { db } from "@/lib/db";
import { requireUser } from "@/server/session";

export const metadata: Metadata = { title: "Jump ahead" };

export default async function TestOutPage({ params }: PageProps<"/test-out/[unitId]">) {
  const { unitId } = await params;
  await requireUser();
  const unit = await db.unit.findUnique({ where: { id: unitId }, select: { order: true, title: true } });
  if (!unit || unit.order < 2) notFound();
  return (
    <TestPlayer
      request={{ kind: "testout", unitId }}
      intro={{
        heading: `Jump to Unit ${unit.order}: ${unit.title}?`,
        points: [
          `Up to ${CHECKPOINT_LENGTH} questions on Unit ${unit.order - 1}. Get ${Math.round(PASS_FRACTION * 100)}% right and every lesson before Unit ${unit.order} opens.`,
          "You won’t see the answers as you go, and there are no hearts, XP or gems.",
          "You can try once an hour for each unit, so make it count.",
        ],
        cta: "Start the test",
      }}
    />
  );
}
