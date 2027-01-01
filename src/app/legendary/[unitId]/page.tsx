/**
 * A unit's Legendary run: the unit replayed in the lesson player with no hints and at most
 * `LEGENDARY_MAX_MISTAKES` mistakes. A unit that isn't finished yet bounces back to the path.
 */
import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { LessonPlayer } from "@/components/player/lesson-player";
import { getLearnerStats } from "@/server/learner";
import { getLegendaryUnit } from "@/server/legendary";
import { LessonError } from "@/server/lessons";
import { requireUser } from "@/server/session";

export const metadata: Metadata = { title: "Legendary" };

export default async function LegendaryPage({ params }: PageProps<"/legendary/[unitId]">) {
  const { unitId } = await params;
  const user = await requireUser();
  let unit;
  try {
    unit = await getLegendaryUnit(user.id, unitId);
  } catch (e) {
    if (e instanceof LessonError && e.code === "locked") redirect("/learn");
    if (e instanceof LessonError) notFound();
    throw e;
  }
  const stats = await getLearnerStats(user);
  return (
    <LessonPlayer
      session={{ kind: "legendary", unitId, unitTitle: `Unit ${unit.order}: ${unit.title}` }}
      hearts={stats.hearts}
      nextHeartAt={stats.nextHeartAt}
      soundEffects={user.soundEffects}
    />
  );
}
