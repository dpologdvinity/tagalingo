/**
 * One learner in a list (search results, followers, following): avatar, name, @username linking to their
 * profile, and a Follow button unless it is the viewer. Public fields only.
 */
import Link from "next/link";
import { FollowButton } from "@/components/follow-button";
import { Avatar } from "@/components/ui";
import type { PersonRow } from "@/server/social";

export function PersonListItem({ person }: { person: PersonRow }) {
  return (
    <li className="flex items-center gap-3 rounded-2xl px-3 py-2.5">
      <Avatar name={person.name} hue={person.avatarHue} size={44} />
      <Link href={`/u/${person.username}`} className="min-w-0 flex-1 hover:underline">
        <span className="block truncate text-lg font-bold">{person.name}</span>
        <span className="block truncate text-sm text-ink-soft">@{person.username}</span>
      </Link>
      {person.isMe ? (
        <span className="shrink-0 font-bold text-ink-soft">You</span>
      ) : (
        <FollowButton username={person.username} name={person.name} following={person.viewerFollows} />
      )}
    </li>
  );
}

/** A bordered list of people with an accessible name. */
export function PersonList({ label, people }: { label: string; people: PersonRow[] }) {
  return (
    <ul aria-label={label} className="space-y-1 rounded-3xl border-2 border-line bg-surface p-2 sm:p-3">
      {people.map((p) => (
        <PersonListItem key={p.userId} person={p} />
      ))}
    </ul>
  );
}
