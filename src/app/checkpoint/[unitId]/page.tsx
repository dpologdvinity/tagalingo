/** A unit's checkpoint: a review test over the unit that crowns it on a pass. */
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { TestPlayer } from "@/components/player/test-player";
import { CHECKPOINT_GEMS } from "@/lib/game/gems";
import { CHECKPOINT_LENGTH, PASS_FRACTION } from "@/lib/game/assessment";
import { db } from "@/lib/db";
import { requireUser } from "@/server/session";

export const metadata: Metadata = { title: "Unit checkpoint" };

export default async function CheckpointPage({ params }: PageProps<"/checkpoint/[unitId]">) {
  const { unitId } = await params;
  await requireUser();
  const unit = await db.unit.findUnique({ where: { id: unitId }, select: { order: true, title: true } });
  if (!unit) notFound();
  return (
    <TestPlayer
      request={{ kind: "checkpoint", unitId }}
      intro={{
        heading: `Unit ${unit.order} checkpoint: ${unit.title}`,
        points: [
          `Up to ${CHECKPOINT_LENGTH} questions from across the unit. Get ${Math.round(PASS_FRACTION * 100)}% right to crown it.`,
          `The first time you pass, you earn ${CHECKPOINT_GEMS} gems. No hearts to lose, and you can retry as often as you like.`,
          "You won’t see the answers as you go.",
        ],
        cta: "Start the checkpoint",
      }}
    />
  );
}
