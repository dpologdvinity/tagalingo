/**
 * The friends screen's "Friend streaks" card: each shared streak with the friend's avatar, the count and who
 * still has to reach today's goal, then invites received (accept or decline) and sent (cancel). Invites start
 * from a mutual friend's profile. Server component; the buttons are the client part.
 */
import Link from "next/link";
import { FriendStreakButton } from "@/components/friend-streak-buttons";
import { SunIcon } from "@/components/icons";
import { Avatar, Card } from "@/components/ui";
import { MAX_FRIEND_STREAKS } from "@/lib/game/friend-streak";
import type { FriendStreakView, FriendStreaks } from "@/server/friend-streaks";

/** Whose turn it is on the day the streak is waiting on. */
function status(s: FriendStreakView): string {
  const first = s.friend.name.split(/\s+/)[0] ?? s.friend.name;
  if (s.youDone) return `You’ve reached your goal. Waiting for ${first}.`;
  if (s.friendDone) return `${first} has reached their goal. Your turn!`;
  return s.length === 0
    ? "Both reach your daily goal on the same day to start it."
    : "Both reach your daily goal to keep it.";
}

export function FriendStreaksCard({ streaks }: { streaks: FriendStreaks }) {
  const { active, incoming, outgoing } = streaks;
  const empty = active.length === 0 && incoming.length === 0 && outgoing.length === 0;
  return (
    <Card label="Friend streaks">
      <h2 className="font-display text-2xl">Friend streaks</h2>
      <p className="mb-3 text-ink-soft">
        A friend streak grows each day you both reach your daily goal, and ends if either of you misses a day. Streak
        freezes don’t cover it. Up to {MAX_FRIEND_STREAKS}, started from the profile of someone you follow who follows
        you back.
      </p>
      {empty && <p className="font-bold">No friend streaks yet.</p>}

      {active.length > 0 && (
        <ul aria-label="Your friend streaks" className="space-y-2">
          {active.map((s) => (
            <li key={s.id} className="flex flex-wrap items-center gap-3 rounded-2xl border-2 border-line p-3">
              <Avatar name={s.friend.name} hue={s.friend.avatarHue} size={44} />
              <div className="min-w-36 flex-1">
                <Link href={`/u/${s.friend.username}`} className="font-bold hover:underline">
                  {s.friend.name}
                </Link>
                <p className="text-sm text-ink-soft">{status(s)}</p>
              </div>
              {/* The count above its End button keeps the row narrow on a phone; the wider "End?" question wraps below. */}
              <div className="ml-auto flex flex-col items-end gap-1">
                <p className="flex items-center gap-1 font-display text-2xl leading-none">
                  <SunIcon size={26} className="text-mango" />
                  {s.length}
                  <span className="sr-only">{s.length === 1 ? " day" : " days"}</span>
                </p>
                <FriendStreakButton streakId={s.id} kind="end" name={s.friend.name} username={s.friend.username} />
              </div>
            </li>
          ))}
        </ul>
      )}

      {incoming.length > 0 && (
        <>
          <h3 className="mb-2 mt-4 font-bold">Invites for you</h3>
          <ul aria-label="Friend streak invites for you" className="space-y-2">
            {incoming.map((i) => (
              <li key={i.id} className="flex flex-wrap items-center gap-3">
                <Avatar name={i.person.name} hue={i.person.avatarHue} size={40} />
                <Link href={`/u/${i.person.username}`} className="min-w-32 flex-1 font-bold hover:underline">
                  {i.person.name}
                </Link>
                <span className="ml-auto flex gap-2">
                  <FriendStreakButton streakId={i.id} kind="accept" name={i.person.name} username={i.person.username} />
                  <FriendStreakButton
                    streakId={i.id}
                    kind="decline"
                    name={i.person.name}
                    username={i.person.username}
                  />
                </span>
              </li>
            ))}
          </ul>
        </>
      )}

      {outgoing.length > 0 && (
        <>
          <h3 className="mb-2 mt-4 font-bold">Invites you sent</h3>
          <ul aria-label="Friend streak invites you sent" className="space-y-2">
            {outgoing.map((i) => (
              <li key={i.id} className="flex flex-wrap items-center gap-3">
                <Avatar name={i.person.name} hue={i.person.avatarHue} size={40} />
                <span className="min-w-32 flex-1">
                  <Link href={`/u/${i.person.username}`} className="font-bold hover:underline">
                    {i.person.name}
                  </Link>
                  <span className="block text-sm text-ink-soft">Waiting for an answer</span>
                </span>
                <FriendStreakButton streakId={i.id} kind="cancel" name={i.person.name} username={i.person.username} />
              </li>
            ))}
          </ul>
        </>
      )}
    </Card>
  );
}
