/**
 * How many exercises each unit offers a placement, checkpoint or test-out. Kept apart from
 * `assessment.ts` because the path (`course.ts`) needs it and `assessment.ts` needs the lesson engine,
 * which needs the path.
 */
import "server-only";
import { db } from "@/lib/db";
import { Prisma } from "@/generated/prisma/client";
import { UNTESTABLE_TYPES } from "@/lib/game/assessment";

/** Unit id → approved, testable exercises (see `UNTESTABLE_TYPES`). Units with none are absent. */
export async function unitTestPools(): Promise<Map<string, number>> {
  const rows = await db.$queryRaw<{ unitId: string; n: number }[]>`
    SELECT s."unitId" AS "unitId", COUNT(*)::int AS n
    FROM "Exercise" e
    JOIN "Lesson" l ON l.id = e."lessonId"
    JOIN "Skill" s ON s.id = l."skillId"
    WHERE e.status = 'APPROVED' AND e.type::text NOT IN (${Prisma.join([...UNTESTABLE_TYPES])})
    GROUP BY s."unitId"`;
  return new Map(rows.map((r) => [r.unitId, r.n]));
}
