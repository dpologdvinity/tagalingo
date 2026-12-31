/**
 * Stories: every story in course order, grouped by unit. An open story links to its reader; a read one
 * shows its best score; a locked one shows its title and the lesson that unlocks it.
 */
import type { Metadata } from "next";
import Link from "next/link";
import { CheckIcon, LockIcon, StoryIcon } from "@/components/icons";
import { listStories, type StoryListItem } from "@/server/stories";
import { requireUser } from "@/server/session";

export const metadata: Metadata = { title: "Stories" };

function StoryRow({ story }: { story: StoryListItem }) {
  if (story.state === "locked") {
    return (
      <div className="flex items-start gap-3 rounded-3xl border-2 border-dashed border-line px-5 py-4 text-ink-soft">
        <LockIcon size={22} className="mt-1 shrink-0" />
        <div>
          <h3 className="font-bold">
            <span lang="tl">{story.title}</span> <span className="font-normal">· {story.titleEn}</span>
          </h3>
          <p>{story.hint}</p>
        </div>
      </div>
    );
  }
  const read = story.state === "completed";
  return (
    <Link
      href={`/stories/${story.slug}`}
      className="flex items-center gap-4 rounded-3xl border-2 border-line bg-surface px-5 py-4 shadow-press hover:bg-seaglass active:translate-y-[2px] active:shadow-none"
    >
      <span
        aria-hidden
        className={`flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl ${read ? "bg-lagoon-soft text-lagoon-fg" : "bg-mango-soft text-mango-fg"}`}
      >
        {read ? <CheckIcon size={26} /> : <StoryIcon size={26} />}
      </span>
      <span className="min-w-0 flex-1">
        <span lang="tl" className="block font-display text-xl">
          {story.title}
        </span>
        <span className="block text-ink-soft">{story.titleEn}</span>
      </span>
      <span className="shrink-0 text-right text-sm font-bold">
        {read && story.best ? (
          <>
            <span className="block text-lagoon-fg">Read</span>
            <span className="block text-ink-soft">
              Best {story.best.correct}/{story.best.total}
            </span>
          </>
        ) : (
          <span className="text-mango-fg">New</span>
        )}
      </span>
    </Link>
  );
}

export default async function StoriesPage() {
  const user = await requireUser();
  const units = await listStories(user.id);
  return (
    <div className="space-y-6">
      <header>
        <h1 className="font-display text-4xl">Stories</h1>
        <p className="mt-1 text-ink-soft">
          Short stories in Tagalog, told only with words from your lessons. Tap a word for its meaning; answer the
          questions as you read. Each unit’s story opens when you finish the unit’s first lesson.
        </p>
      </header>
      {units.length === 0 ? (
        <p className="rounded-3xl border-2 border-dashed border-line p-5 text-ink-soft">No stories yet.</p>
      ) : (
        units.map(({ unit, stories }) => (
          <section key={unit.id} aria-labelledby={`unit-${unit.id}`} className="space-y-3">
            <h2
              id={`unit-${unit.id}`}
              className="rounded-2xl px-4 py-2 font-display text-xl text-white"
              style={{ background: unit.color }}
            >
              Unit {unit.order}: <span lang="tl">{unit.title}</span>
            </h2>
            <ul className="space-y-3">
              {stories.map((story) => (
                <li key={story.slug}>
                  <StoryRow story={story} />
                </li>
              ))}
            </ul>
          </section>
        ))
      )}
    </div>
  );
}
