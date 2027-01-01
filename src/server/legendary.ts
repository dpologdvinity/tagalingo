/**
 * Legendary runs: a finished unit replayed as a challenge (rules in `lib/game/legendary`).
 *
 * A run is a `LessonAttempt` of kind LEGENDARY with the unit in `unitId` and its exercises snapshotted in
 * `exerciseIds`, so content loaded mid-run never changes what it asks. Everything after the start is the
 * lesson engine's (`lessons.ts`): `submitAnswer` grades each Check (idempotent by request id) and ends the run
 * on the mistake past the cap, and `completeAttempt` pays a pass under the learner lock.
 *
 * Nothing in a run hints: it sends no grammar cards and no pattern links (which drive the "?" help), and
 * Explain is refused until the run is over (`explain.ts`). Hearts are neither needed nor lost.
 */
import "server-only";
import { db } from "@/lib/db";
import { toClientExercise } from "@/lib/content/client-view";
import { isPlayableLesson } from "@/lib/game/path";
import {
  isProduction,
  LEGENDARY_TYPES_EXCLUDED,
  legendarySize,
  legendaryUnlocked,
  pickLegendary,
} from "@/lib/game/legendary";
import { hash, rng, shuffle } from "@/lib/random";
import type { User } from "@/generated/prisma/client";
import { LessonError, playable, type StartedAttempt } from "./lessons";
import { lockLearner } from "./lock";

/** The unit a run is about, for the player's header. */
export type LegendaryUnit = { id: string; order: number; title: string; passed: boolean };

/** The unit with its lessons' approved-exercise counts and the learner's progress on each. */
async function loadUnit(userId: string, unitId: string) {
  const unit = await db.unit.findUnique({
    where: { id: unitId },
    select: {
      id: true,
      order: true,
      title: true,
      skills: {
        select: {
          lessons: {
            select: {
              _count: { select: { exercises: { where: { status: "APPROVED" } } } },
              progress: { where: { userId }, select: { lessonId: true } },
            },
          },
        },
      },
      legends: { where: { userId }, select: { unitId: true } },
    },
  });
  if (!unit) throw new LessonError("not_found", "That unit doesn't exist.");
  const lessons = unit.skills.flatMap((s) =>
    s.lessons.map((l) => ({ playable: isPlayableLesson(l._count.exercises), complete: l.progress.length > 0 })),
  );
  return { unit, lessons };
}

/** The unit's drawable exercises (approved, valid, not excluded), each with its skill and kind. */
async function legendaryPool(unitId: string) {
  const rows = await db.exercise.findMany({
    where: { status: "APPROVED", type: { notIn: [...LEGENDARY_TYPES_EXCLUDED] }, lesson: { skill: { unitId } } },
    select: { id: true, type: true, payload: true, lesson: { select: { skillId: true } } },
    orderBy: { id: "asc" },
  });
  return playable(rows).map((p) => ({
    ...p,
    id: p.row.id,
    group: p.row.lesson.skillId,
    production: isProduction({
      type: p.parsed.type,
      mode: "mode" in p.parsed.payload ? p.parsed.payload.mode : undefined,
    }),
  }));
}

/** The unit for the run's page; throws `not_found` or `locked` like `startLegendary` would. */
export async function getLegendaryUnit(userId: string, unitId: string): Promise<LegendaryUnit> {
  const [{ unit, lessons }, pool] = await Promise.all([loadUnit(userId, unitId), legendaryPool(unitId)]);
  if (!legendaryUnlocked(lessons, pool.length))
    throw new LessonError("locked", "Finish every lesson in this unit to play it at Legendary.");
  return { id: unit.id, order: unit.order, title: unit.title, passed: unit.legends.length > 0 };
}

/** Start a run over a finished unit. Any unfinished run of the same unit is abandoned. */
export async function startLegendary(user: User, unitId: string, now = new Date()): Promise<StartedAttempt> {
  const [{ lessons }, pool] = await Promise.all([loadUnit(user.id, unitId), legendaryPool(unitId)]);
  if (!legendaryUnlocked(lessons, pool.length))
    throw new LessonError("locked", "Finish every lesson in this unit to play it at Legendary.");
  const random = rng(hash(`${user.id}:LEGENDARY:${unitId}:${now.getTime()}`));
  const picked = pickLegendary(pool, legendarySize(pool.length), (xs) => shuffle(xs, random));
  const exerciseIds = picked.map((p) => p.id);
  const attempt = await db.$transaction(async (tx) => {
    await lockLearner(tx, user.id);
    await tx.lessonAttempt.updateMany({
      where: { userId: user.id, kind: "LEGENDARY", status: "IN_PROGRESS", unitId },
      data: { status: "FAILED", completedAt: now },
    });
    return tx.lessonAttempt.create({
      data: { userId: user.id, kind: "LEGENDARY", unitId, exerciseIds, startedAt: now },
    });
  });
  return {
    attemptId: attempt.id,
    exercises: picked.map((p) => toClientExercise(p.id, p.parsed)),
    cards: [],
    exercisePatterns: {},
  };
}
