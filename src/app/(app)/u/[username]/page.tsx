/**
 * A learner's public profile. Every signed-in learner can see it; a private profile shows only the name
 * and username (and everything to its owner). Never shows an email, timezone or any setting. A visible
 * profile also shows its friend streaks (leaving out friends whose own profile is private) and monthly
 * badges, and a mutual friend gets the button to start a friend streak.
 */
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { TierBadge } from "@/components/league";
import { FollowButton } from "@/components/follow-button";
import { FriendStreakButton, InviteFriendStreakButton } from "@/components/friend-streak-buttons";
import { BoltIcon, StarIcon, SunIcon } from "@/components/icons";
import { Avatar, Card } from "@/components/ui";
import { friendStreakWith, getProfileFriendStreaks } from "@/server/friend-streaks";
import { getMonthlyBadges } from "@/server/monthly";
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
  const [friendStreaks, badges, together] = stats
    ? await Promise.all([
        getProfileFriendStreaks(viewer.id, person.userId),
        getMonthlyBadges(person.userId),
        isMe ? null : friendStreakWith(viewer.id, person.userId),
      ])
    : [[], [], null];
  const shared = together?.streak ?? null;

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

      {together?.mutual && (
        <section aria-label="Friend streak together" className="flex flex-wrap items-center justify-end gap-3">
          {!shared && !profile.isPrivate && <InviteFriendStreakButton username={person.username} name={person.name} />}
          {shared?.status === "PENDING" && shared.invitedByMe && (
            <>
              <p className="text-ink-soft">Friend streak invite sent.</p>
              <FriendStreakButton streakId={shared.id} kind="cancel" name={person.name} username={person.username} />
            </>
          )}
          {shared?.status === "PENDING" && !shared.invitedByMe && (
            <>
              <p className="font-bold">{person.name} invited you to a friend streak.</p>
              <FriendStreakButton streakId={shared.id} kind="accept" name={person.name} username={person.username} />
              <FriendStreakButton streakId={shared.id} kind="decline" name={person.name} username={person.username} />
            </>
          )}
          {shared?.status === "ACTIVE" && (
            <Link href="/friends" className="font-bold text-lagoon-fg hover:underline">
              You have a friend streak together
            </Link>
          )}
        </section>
      )}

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

          <Card label="Friend streaks">
            <h2 className="mb-3 font-display text-2xl">Friend streaks</h2>
            {friendStreaks.length === 0 ? (
              <p className="text-ink-soft">No friend streaks yet.</p>
            ) : (
              <ul aria-label={`${person.name}’s friend streaks`} className="grid gap-2">
                {friendStreaks.map((s) => (
                  <li key={s.friend.userId} className="flex items-center gap-3 rounded-2xl border-2 border-line p-3">
                    <Avatar name={s.friend.name} hue={s.friend.avatarHue} size={36} />
                    <Link
                      href={`/u/${s.friend.username}`}
                      className="min-w-0 flex-1 truncate font-bold hover:underline"
                    >
                      {s.friend.name}
                    </Link>
                    <span className="flex items-center gap-1 font-display text-xl leading-none">
                      <SunIcon size={22} className="text-mango" />
                      {s.length}
                      <span className="sr-only">{s.length === 1 ? " day" : " days"}</span>
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </Card>

          <Card label="Monthly badges">
            <h2 className="mb-3 font-display text-2xl">Monthly badges</h2>
            {badges.length === 0 ? (
              <p className="text-ink-soft">No monthly badges yet. Complete a month’s challenge to earn one.</p>
            ) : (
              <ul aria-label={`${person.name}’s monthly badges`} className="flex flex-wrap gap-3">
                {badges.map((b) => (
                  <li
                    key={b.month}
                    title={b.title}
                    className="flex w-20 flex-col items-center rounded-2xl border-2 border-mango bg-mango-soft px-2 py-3 text-center"
                  >
                    <StarIcon size={28} className="text-mango-fg" />
                    <span className="mt-1 text-sm font-bold leading-tight">{b.label}</span>
                    <span className="sr-only">: {b.title}</span>
                  </li>
                ))}
              </ul>
            )}
          </Card>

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
