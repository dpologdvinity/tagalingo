/**
 * A learner's public profile. Every signed-in learner can see it; a private profile shows only the name
 * and username (and everything to its owner). Never shows an email, timezone or any setting.
 */
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { TierBadge } from "@/components/league";
import { FollowButton } from "@/components/follow-button";
import { BoltIcon, StarIcon, SunIcon } from "@/components/icons";
import { Avatar, Card } from "@/components/ui";
import { getProfile } from "@/server/social";
import { requireUser } from "@/server/session";
import { ReportForm } from "./report-form";

export const metadata: Metadata = { title: "Learner profile" };

export default async function PublicProfilePage({ params }: PageProps<"/u/[username]">) {
  const viewer = await requireUser();
  const { username } = await params;
  const profile = await getProfile(viewer.id, username);
  if (!profile) notFound();
  const { person, stats, isMe } = profile;
  const base = `/u/${person.username}` as const;

  return (
    <div className="space-y-6">
      <header className="flex items-center gap-4">
        <Avatar name={person.name} hue={person.avatarHue} size={72} />
        <div className="min-w-0 flex-1">
          <h1 className="truncate font-display text-4xl">{person.name}</h1>
          <p className="truncate text-ink-soft">@{person.username}</p>
          {stats && <p className="text-ink-soft">Learning since {stats.joined}</p>}
        </div>
        {/* A private profile can no longer be followed, but an existing follow can always be undone. */}
        {!isMe && (!profile.isPrivate || profile.viewerFollows) && (
          <FollowButton username={person.username} name={person.name} following={profile.viewerFollows} />
        )}
      </header>

      {!stats ? (
        <Card>
          <p className="font-bold">This profile is private.</p>
          <p className="text-ink-soft">{person.name} has chosen to share only their name and username.</p>
        </Card>
      ) : (
        <>
          {isMe && profile.isPrivate && (
            <p className="rounded-2xl border-2 border-mango bg-mango-soft px-4 py-3 font-bold">
              Your profile is private, so others see only your name and username. You can change this in your profile
              settings.
            </p>
          )}
          <dl className="grid grid-cols-2 gap-3">
            {[
              { icon: SunIcon, color: "text-mango", value: stats.streak, label: "Day streak" },
              { icon: BoltIcon, color: "text-mango", value: stats.totalXp.toLocaleString("en"), label: "Total XP" },
            ].map(({ icon: Icon, color, value, label }) => (
              <div
                key={label}
                className="relative flex flex-col-reverse justify-center rounded-2xl border-2 border-line bg-surface py-4 pl-[calc(1.75rem+30px)] pr-4"
              >
                <dt className="text-sm text-ink-soft">
                  <Icon size={30} className={`absolute left-4 top-1/2 -translate-y-1/2 ${color}`} />
                  {label}
                </dt>
                <dd className="font-display text-2xl leading-none">{value}</dd>
              </div>
            ))}
            <div className="relative col-span-2 flex flex-col-reverse justify-center rounded-2xl border-2 border-line bg-surface py-4 pl-[calc(1.75rem+30px)] pr-4">
              <dt className="text-sm text-ink-soft">
                <span className="absolute left-4 top-1/2 -translate-y-1/2">
                  <TierBadge tier={stats.leagueTier} size={30} />
                </span>
                League
              </dt>
              <dd className="font-display text-2xl leading-none">{stats.leagueName}</dd>
            </div>
          </dl>

          <nav aria-label="Followers and following" className="flex gap-3">
            <Link
              href={`${base}/followers`}
              className="flex-1 rounded-2xl border-2 border-line bg-surface px-4 py-3 text-center hover:bg-seaglass"
            >
              <span className="block font-display text-2xl leading-none">{stats.followers}</span>
              <span className="text-sm text-ink-soft">{stats.followers === 1 ? "Follower" : "Followers"}</span>
            </Link>
            <Link
              href={`${base}/following`}
              className="flex-1 rounded-2xl border-2 border-line bg-surface px-4 py-3 text-center hover:bg-seaglass"
            >
              <span className="block font-display text-2xl leading-none">{stats.following}</span>
              <span className="text-sm text-ink-soft">Following</span>
            </Link>
          </nav>

          <Card>
            <h2 className="mb-3 font-display text-2xl">Achievements</h2>
            {stats.achievements.length === 0 ? (
              <p className="text-ink-soft">No achievements yet.</p>
            ) : (
              <ul className="grid gap-2">
                {stats.achievements.map((a) => (
                  <li
                    key={a.key}
                    className="flex items-center gap-3 rounded-2xl border-2 border-mango bg-mango-soft p-3"
                  >
                    <StarIcon size={30} className="shrink-0 text-mango-fg" />
                    <span className="font-bold">{a.title}</span>
                    <span className="text-sm text-ink-soft">
                      Tier {a.tier} of {a.tiers}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </>
      )}

      {isMe ? (
        <p className="flex gap-6 font-bold text-lagoon-fg">
          <Link href="/friends" className="hover:underline">
            Find friends
          </Link>
          <Link href="/profile" className="hover:underline">
            Edit profile
          </Link>
        </p>
      ) : (
        <ReportForm username={person.username} />
      )}
    </div>
  );
}
