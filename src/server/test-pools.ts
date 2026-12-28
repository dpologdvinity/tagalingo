/**
 * How many exercises each unit offers a placement, checkpoint or test-out. Kept apart from
 * `assessment.ts` because the path (`course.ts`) needs it and `assessment.ts` needs the lesson engine,
 * which needs the path.
 */
import "server-only";
import { db } from "@/lib/db";
import { Prisma } from "@/generated/prisma/client";
import { UNTESTABLE_TYPES } from "@/lib/game/assessment";

/** The pools change only when content is loaded, so a minute-old answer is as good as a fresh one. */
const TTL_MS = 60_000;
let cached: { at: number; pools: Map<string, number> } | null = null;

/**
 * Unit id → approved, testable exercises (see `UNTESTABLE_TYPES`). Units with none are absent. Cached for a
 * minute per process: the path asks on every `/learn` render and a placement asks on every answer, and the
 * count is a grouped scan of every exercise.
 */
export async function unitTestPools(now = Date.now()): Promise<Map<string, number>> {
  if (cached && now - cached.at < TTL_MS) return cached.pools;
  const pools = await loadPools();
  cached = { at: now, pools };
  return pools;
}

/** Forget the cached pools (tests that change content). */
export function resetTestPools(): void {
  cached = null;
}

async function loadPools(): Promise<Map<string, number>> {
  const rows = await db.$queryRaw<{ unitId: string; n: number }[]>`
    SELECT s."unitId" AS "unitId", COUNT(*)::int AS n
    FROM "Exercise" e
    JOIN "Lesson" l ON l.id = e."lessonId"
    JOIN "Skill" s ON s.id = l."skillId"
    WHERE e.status = 'APPROVED' AND e.type::text NOT IN (${Prisma.join([...UNTESTABLE_TYPES])})
    GROUP BY s."unitId"`;
  return new Map(rows.map((r) => [r.unitId, r.n]));
}
