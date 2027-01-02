/**
 * Loading the shipped stories (`stories/*.json`) into the database, with the release-ownership rules exercises
 * follow (see `live-content.ts` and `released.ts`):
 *
 * - A story is one `Story` row per slug; its metadata (unit, position, titles) is updated in place.
 * - Its content is versioned: the APPROVED `StoryVersion` is the one served. An edit RETIRES that version and
 *   adds the new one (or restores a retired version the file matches again, so a revert brings back the
 *   original row), so a learner mid-read keeps grading against the version they started.
 * - Only versions the release owns are retired: a served version whose payload no longer matches its release
 *   fingerprint was changed outside a release and is kept, reported as a conflict.
 * - A story the files drop keeps its row and its learners' progress; its served version is retired.
 * - Nothing is deleted, and loading the same files twice changes nothing.
 *
 * `mergeStories` runs inside the caller's transaction (`loadLiveContent` for content:load); `importStories` wraps
 * it in one of its own for the seed and the integration-test setup.
 */
import type { ExerciseStatus, Prisma, PrismaClient } from "@/generated/prisma/client";
import type { CourseDefinition } from "./course";
import { canonicalJson } from "./persist";
import { markStoryVersionsReleased, releasedStoryVersionIds } from "./released";
import { readShippedStories } from "./shipped";
import type { StoryFile } from "./story-schema";

/** A stored version of one story, with whether the release owns it (`released.ts`). */
export type ExistingStoryVersion = { id: string; payload: unknown; status: ExerciseStatus; released: boolean };

const newCounts = () => ({
  added: 0,
  restored: 0,
  retired: 0,
  kept: 0,
  conflicts: [] as string[],
  warnings: [] as string[],
});
export type StoryLoadCounts = ReturnType<typeof newCounts>;

/**
 * Plan making one story's served version match its file. `retire` lists versions to retire, then either
 * `restore` names a retired version to serve again or `add` says to store the file's payload as a new version.
 * `released` lists the existing versions to fingerprint as shipped (an added version is fingerprinted too).
 */
export function planStoryLoad(file: Pick<StoryFile, "slug" | "payload">, versions: readonly ExistingStoryVersion[]) {
  const counts = newCounts();
  const key = canonicalJson(file.payload);
  const live = versions.find((v) => v.status === "APPROVED");
  if (live && canonicalJson(live.payload) === key) {
    counts.kept++;
    return { add: false, retire: [] as string[], restore: null as string | null, released: [live.id], counts };
  }
  const nothing = { add: false, retire: [] as string[], restore: null as string | null, released: [] as string[] };
  if (live && !live.released) {
    counts.conflicts.push(`story ${file.slug} (its served version was changed outside a release; kept)`);
    return { ...nothing, counts };
  }
  const match = versions.find((v) => v.status !== "APPROVED" && canonicalJson(v.payload) === key);
  if (match?.status === "REJECTED") {
    counts.conflicts.push(`story ${file.slug} (this version was rejected in the database)`);
    return { ...nothing, counts };
  }
  const retire = live ? [live.id] : [];
  counts.retired += retire.length;
  if (match) {
    counts.restored++;
    return { add: false, retire, restore: match.id, released: [match.id], counts };
  }
  counts.added++;
  return { add: true, retire, restore: null, released: [] as string[], counts };
}

/** Plan for a story the release no longer ships: retire its served version if the release owns it. */
export function planDroppedStory(slug: string, versions: readonly ExistingStoryVersion[]) {
  const live = versions.find((v) => v.status === "APPROVED");
  if (!live) return { retire: [] as string[], warning: null };
  if (!live.released)
    return { retire: [] as string[], warning: `story ${slug} is served but not in the release (kept)` };
  return { retire: [live.id], warning: null };
}

/** Merge the shipped stories into the course, in the caller's transaction. Idempotent. */
export async function mergeStories(
  tx: Prisma.TransactionClient,
  courseId: string,
  files: readonly StoryFile[],
): Promise<StoryLoadCounts> {
  const counts = newCounts();
  const units = await tx.unit.findMany({ where: { courseId }, select: { id: true, slug: true } });
  const unitIds = new Map(units.map((u) => [u.slug, u.id]));
  const existing = await tx.story.findMany({
    where: { courseId },
    select: {
      id: true,
      slug: true,
      versions: { select: { id: true, payload: true, status: true }, orderBy: { createdAt: "asc" } },
    },
  });
  const owned = await releasedStoryVersionIds(
    tx,
    existing.map((s) => s.id),
  );
  const versionsOf = (story: (typeof existing)[number] | undefined): ExistingStoryVersion[] =>
    (story?.versions ?? []).map((v) => ({ ...v, released: owned.has(v.id) }));
  const add = (into: StoryLoadCounts, from: StoryLoadCounts) => {
    into.added += from.added;
    into.restored += from.restored;
    into.retired += from.retired;
    into.kept += from.kept;
    into.conflicts.push(...from.conflicts);
    into.warnings.push(...from.warnings);
  };
  const toRelease: string[] = [];

  for (const file of files) {
    const unitId = unitIds.get(file.unit);
    if (!unitId) throw new Error(`Story ${file.slug}: unit "${file.unit}" is not in the course`);
    const meta = { unitId, order: file.order, title: file.title, titleEn: file.titleEn };
    const story = await tx.story.upsert({
      where: { courseId_slug: { courseId, slug: file.slug } },
      create: { courseId, slug: file.slug, ...meta },
      update: meta,
      select: { id: true },
    });
    const plan = planStoryLoad(file, versionsOf(existing.find((s) => s.slug === file.slug)));
    // Retire before serving another version: the partial unique index allows one APPROVED version per story.
    if (plan.retire.length)
      await tx.storyVersion.updateMany({ where: { id: { in: plan.retire } }, data: { status: "RETIRED" } });
    if (plan.restore) {
      await tx.storyVersion.update({
        where: { id: plan.restore },
        data: { status: "APPROVED", reviewNote: file.reviewNote },
      });
    }
    if (plan.add) {
      const created = await tx.storyVersion.create({
        data: { storyId: story.id, payload: file.payload, reviewNote: file.reviewNote },
        select: { id: true },
      });
      toRelease.push(created.id);
    }
    // A kept version takes a corrected review note without becoming a new version.
    for (const id of plan.released) {
      await tx.storyVersion.updateMany({
        where: { id, reviewNote: { not: file.reviewNote } },
        data: { reviewNote: file.reviewNote },
      });
    }
    toRelease.push(...plan.released);
    add(counts, plan.counts);
  }

  const shipped = new Set(files.map((f) => f.slug));
  for (const story of existing.filter((s) => !shipped.has(s.slug))) {
    const plan = planDroppedStory(story.slug, versionsOf(story));
    if (plan.retire.length) {
      await tx.storyVersion.updateMany({ where: { id: { in: plan.retire } }, data: { status: "RETIRED" } });
      counts.retired += plan.retire.length;
    }
    if (plan.warning) counts.warnings.push(plan.warning);
  }
  await markStoryVersionsReleased(tx, toRelease);
  return counts;
}

/** Load the shipped stories into a freshly synced course, in a transaction of their own (seed, test setup). */
export async function importStories(prisma: PrismaClient, def: CourseDefinition, contentDir: string) {
  const files = readShippedStories(def, contentDir);
  const course = await prisma.course.findUniqueOrThrow({ where: { slug: def.course.slug }, select: { id: true } });
  return prisma.$transaction((tx) => mergeStories(tx, course.id, files));
}
