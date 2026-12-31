/**
 * Friends: your friend streaks and invites, your profile link, a search for learners to follow, and what the
 * people you follow have done lately. The search is a plain GET form (`?q=`, `?page=`), so it works without JavaScript and results can
 * be linked; each search counts against the per-learner rate limit.
 */
import type { Metadata } from "next";
import Link from "next/link";
import { CopyLink } from "@/components/copy-link";
import { PersonList } from "@/components/person-row";
import { Avatar, Button, Card } from "@/components/ui";
import { getFriendStreaks } from "@/server/friend-streaks";
import { MIN_SEARCH_CHARS, clampPage, countFollowing, getFeed, searchLearners, searchTerm } from "@/server/social";
import { requireUser } from "@/server/session";
import { FriendStreaksCard } from "./friend-streaks-card";

export const metadata: Metadata = { title: "Friends" };

const field = "w-full rounded-2xl border-2 border-line bg-surface px-4 py-3 outline-none focus:border-lagoon-bright";

export default async function FriendsPage({ searchParams }: PageProps<"/friends">) {
  const user = await requireUser();
  const { q: qParam, page: pageParam } = await searchParams;
  const q = typeof qParam === "string" ? qParam : "";
  const page = clampPage(Number.parseInt(String(pageParam ?? "0"), 10));
  const searching = searchTerm(q) !== null;
  const [search, feed, following, streaks] = await Promise.all([
    searching ? searchLearners(user.id, q, page) : null,
    getFeed(user.id),
    countFollowing(user.id),
    getFriendStreaks(user.id),
  ]);
  const query = `q=${encodeURIComponent(q.trim())}`;

  return (
    <div className="space-y-6">
      <header>
        <h1 className="font-display text-4xl">Friends</h1>
        <p className="text-ink-soft">
          Follow other learners to see them on your Friends league and in your activity feed.
        </p>
      </header>

      <FriendStreaksCard streaks={streaks} />

      <Card label="Your profile link">
        <h2 className="mb-2 font-display text-2xl">Share your profile</h2>
        {user.username ? (
          <>
            <p className="mb-3">
              Your username is <strong>@{user.username}</strong>.{" "}
              {user.profilePrivate && "Your profile is private, so people who open the link see only your name."}
            </p>
            <CopyLink path={`/u/${user.username}`} />
          </>
        ) : (
          <p>
            Pick a username in your{" "}
            <Link href="/profile" className="font-bold text-lagoon-fg hover:underline">
              profile settings
            </Link>{" "}
            to get a link to share.
          </p>
        )}
      </Card>

      <Card label="Find friends">
        <h2 className="mb-3 font-display text-2xl">Find friends</h2>
        <form role="search" method="get" className="flex items-end gap-3">
          <label className="block flex-1">
            <span className="mb-1 block font-bold">Username or name</span>
            <input
              name="q"
              type="search"
              defaultValue={q}
              minLength={MIN_SEARCH_CHARS}
              maxLength={40}
              autoComplete="off"
              className={field}
            />
          </label>
          <Button type="submit">Search</Button>
        </form>
        {q.trim() !== "" && !searching && (
          <p role="status" className="mt-3 font-bold text-gumamela-fg">
            Type at least {MIN_SEARCH_CHARS} characters.
          </p>
        )}
        {search && !search.ok && (
          <p role="alert" className="mt-3 font-bold text-gumamela-fg">
            {search.error}
          </p>
        )}
        {search?.ok && (
          <div className="mt-4 space-y-3">
            {search.page.rows.length === 0 ? (
              <p role="status" className="text-ink-soft">
                {page > 0
                  ? "No more learners."
                  : `Nobody found for “${q.trim()}”. Profiles set to private don’t appear.`}
              </p>
            ) : (
              <PersonList label="Search results" people={search.page.rows} />
            )}
            {(page > 0 || search.page.hasMore) && (
              <nav aria-label="Search pages" className="flex justify-between font-bold text-lagoon-fg">
                {page > 0 ? (
                  <Link href={`/friends?${query}&page=${page - 1}`} className="hover:underline">
                    Previous
                  </Link>
                ) : (
                  <span />
                )}
                {search.page.hasMore && (
                  <Link href={`/friends?${query}&page=${page + 1}`} className="hover:underline">
                    Next
                  </Link>
                )}
              </nav>
            )}
          </div>
        )}
      </Card>

      <Card label="Following">
        <div className="flex items-baseline justify-between gap-3">
          <h2 className="font-display text-2xl">Following</h2>
          {user.username && (
            <Link href={`/u/${user.username}/following`} className="font-bold text-lagoon-fg hover:underline">
              See all {following}
            </Link>
          )}
        </div>
        <p className="mt-1 text-ink-soft">
          {following === 0
            ? "You aren’t following anyone yet. Search above to find friends."
            : `You follow ${following} ${following === 1 ? "learner" : "learners"}.`}{" "}
          {following > 0 && (
            <Link href="/leaderboard?board=friends" className="font-bold text-lagoon-fg hover:underline">
              See the Friends league
            </Link>
          )}
        </p>
      </Card>

      <Card label="Recent activity">
        <h2 className="mb-3 font-display text-2xl">Recent activity</h2>
        {feed.length === 0 ? (
          <p className="text-ink-soft">
            Nothing from the last two weeks yet. Streak milestones, new achievements and league promotions from the
            people you follow show up here.
          </p>
        ) : (
          <ul aria-label="Recent activity from people you follow" className="space-y-1">
            {feed.map((item) => (
              <li key={item.id} className="flex items-center gap-3 rounded-2xl px-3 py-2">
                <Avatar name={item.person.name} hue={item.person.avatarHue} size={40} />
                <p className="min-w-0 flex-1">
                  <Link href={`/u/${item.person.username}`} className="font-bold hover:underline">
                    {item.person.name}
                  </Link>{" "}
                  {item.text}
                </p>
                <time dateTime={item.at.toISOString()} className="shrink-0 text-sm text-ink-soft">
                  {item.at.toLocaleDateString("en", { month: "short", day: "numeric", timeZone: user.timezone })}
                </time>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}
