/**
 * The league page. "My league" is the learner's weekly cohort with promotion and demotion zones; "All
 * learners" (`?board=all`) is the old global XP board, kept as a secondary view.
 */
import type { Metadata } from "next";
import Link from "next/link";
import { LeagueRowItem, TierBadge } from "@/components/league";
import { TrophyIcon } from "@/components/icons";
import { tierName } from "@/lib/game/league";
import { getLeagueView, type LeagueRow, type LeagueView } from "@/server/league";
import { getWeeklyLeaderboard } from "@/server/leaderboard";
import { getFriendsBoard } from "@/server/social";
import { requireUser } from "@/server/session";

export const metadata: Metadata = { title: "Barkada League" };

function timeUntil(iso: string, now = new Date()) {
  const ms = new Date(iso).getTime() - now.getTime();
  const hours = Math.max(0, Math.floor(ms / 3_600_000));
  const days = Math.floor(hours / 24);
  if (days >= 1) return `${days} day${days === 1 ? "" : "s"} ${hours % 24} hr`;
  return `${hours} hr ${Math.max(0, Math.floor((ms % 3_600_000) / 60_000))} min`;
}

const ZONE_STYLE = {
  promote: "bg-lagoon-soft text-lagoon-fg",
  demote: "bg-gumamela-soft text-gumamela-fg",
  stay: "text-ink-soft",
} as const;

/** The heading of a zone: text and an arrow, so colour is never the only signal. */
function zoneTitle(zone: LeagueRow["zone"], league: LeagueView): string {
  if (zone === "promote") return `Promotion zone: the top ${league.promote} move up to ${tierName(league.tier + 1)}`;
  if (zone === "demote") return `Demotion zone: the bottom ${league.demote} drop to ${tierName(league.tier - 1)}`;
  return `Safe zone: you stay in ${league.tierName}`;
}

/**
 * The cohort table: one list per zone, each named by its own heading and numbered from its first rank
 * (`start`), so a screen reader hears "Promotion zone, list, 7 items" instead of headings mixed into one list.
 * A tier with no zone to show (a lone learner, the top or lowest tier) is a single labelled list.
 */
function CohortList({ league }: { league: LeagueView }) {
  const groups: { zone: LeagueRow["zone"]; rows: LeagueRow[] }[] = [];
  for (const row of league.rows) {
    const last = groups[groups.length - 1];
    if (last && last.zone === row.zone) last.rows.push(row);
    else groups.push({ zone: row.zone, rows: [row] });
  }
  const single = groups.length === 1 && groups[0].zone === "stay";
  if (single) {
    return (
      <ol
        aria-label={`${league.tierName} League standings`}
        className="space-y-1 rounded-3xl border-2 border-line bg-surface p-2 sm:p-3"
      >
        {league.rows.map((r) => (
          <LeagueRowItem key={r.userId} row={r} />
        ))}
      </ol>
    );
  }
  return (
    <div className="space-y-2 rounded-3xl border-2 border-line bg-surface p-2 sm:p-3">
      {groups.map((g) => {
        const id = `zone-${g.zone}`;
        const up = g.zone === "promote";
        return (
          <section key={g.zone} aria-labelledby={id} className="space-y-1">
            <h2 id={id} className={`rounded-xl px-3 py-1.5 text-sm font-bold ${ZONE_STYLE[g.zone]}`}>
              {g.zone !== "stay" && <span aria-hidden>{up ? "▲ " : "▼ "}</span>}
              {zoneTitle(g.zone, league)}
            </h2>
            <ol start={g.rows[0].rank} className="space-y-1">
              {g.rows.map((r) => (
                <LeagueRowItem key={r.userId} row={r} />
              ))}
            </ol>
          </section>
        );
      })}
    </div>
  );
}

function Tabs({ board }: { board: "league" | "friends" | "all" }) {
  const link = (active: boolean) =>
    `rounded-2xl px-4 py-2 font-bold ${active ? "bg-lagoon-soft text-lagoon-fg" : "text-ink-soft hover:bg-seaglass"}`;
  return (
    <div className="space-y-2">
      <nav aria-label="League boards" className="flex flex-wrap items-center gap-2">
        <Link
          href="/leaderboard"
          className={link(board === "league")}
          aria-current={board === "league" ? "page" : undefined}
        >
          My league
        </Link>
        <Link
          href="/leaderboard?board=friends"
          className={link(board === "friends")}
          aria-current={board === "friends" ? "page" : undefined}
        >
          Friends
        </Link>
        <Link
          href="/leaderboard?board=all"
          className={link(board === "all")}
          aria-current={board === "all" ? "page" : undefined}
        >
          All learners
        </Link>
      </nav>
      <p className="px-1">
        <Link href="/friends" className="font-bold text-lagoon-fg hover:underline">
          Find friends
        </Link>
      </p>
    </div>
  );
}

export default async function LeaderboardPage({ searchParams }: PageProps<"/leaderboard">) {
  const user = await requireUser();
  const { board: boardParam } = await searchParams;
  const board = boardParam === "all" ? "all" : boardParam === "friends" ? "friends" : "league";

  if (board === "friends") {
    const friends = await getFriendsBoard(user.id);
    return (
      <div className="space-y-6">
        <header className="flex items-center gap-4">
          <TrophyIcon size={56} className="text-mango" />
          <div>
            <h1 className="font-display text-4xl">Barkada League</h1>
            <p className="text-ink-soft">
              You and the learners you follow, by XP since Monday. It resets in {timeUntil(friends.resetsAt)}.
            </p>
          </div>
        </header>
        <Tabs board="friends" />
        {friends.following === 0 && (
          <p className="rounded-3xl border-2 border-dashed border-line p-8 text-center text-ink-soft">
            You aren’t following anyone yet.{" "}
            <Link href="/friends" className="font-bold text-lagoon-fg hover:underline">
              Find friends
            </Link>{" "}
            to race them here.
          </p>
        )}
        <ol aria-label="Friends this week" className="space-y-1 rounded-3xl border-2 border-line bg-surface p-2 sm:p-3">
          {friends.rows.map((r) => (
            <LeagueRowItem key={r.userId} row={{ ...r, zone: "stay" }} />
          ))}
        </ol>
      </div>
    );
  }

  if (board === "all") {
    const all = await getWeeklyLeaderboard(user.id);
    return (
      <div className="space-y-6">
        <header className="flex items-center gap-4">
          <TrophyIcon size={56} className="text-mango" />
          <div>
            <h1 className="font-display text-4xl">Barkada League</h1>
            <p className="text-ink-soft">Everyone’s XP since Monday. It resets in {timeUntil(all.resetsAt)}.</p>
          </div>
        </header>
        <Tabs board="all" />
        {all.rows.length === 0 ? (
          <p className="rounded-3xl border-2 border-dashed border-line p-8 text-center text-ink-soft">
            Nobody has earned XP this week yet. Finish a lesson to take first place.
          </p>
        ) : (
          <ol
            aria-label="All learners this week"
            className="space-y-1 rounded-3xl border-2 border-line bg-surface p-2 sm:p-3"
          >
            {all.rows.map((r) => (
              <LeagueRowItem key={r.userId} row={{ ...r, zone: "stay" }} />
            ))}
          </ol>
        )}
        {all.me && (
          <div>
            <p className="mb-2 px-3 text-ink-soft">
              {all.me.xp === 0 ? "You haven’t earned XP this week yet." : "Your position"}
            </p>
            <ol aria-label="Your position" className="rounded-3xl border-2 border-line bg-surface p-2 sm:p-3">
              <LeagueRowItem row={{ ...all.me, zone: "stay" }} />
            </ol>
          </div>
        )}
      </div>
    );
  }

  const league = await getLeagueView(user.id);
  return (
    <div className="space-y-6">
      <header className="flex items-center gap-4">
        <TierBadge tier={league.tier} size={64} />
        <div>
          <h1 className="font-display text-4xl">Barkada League</h1>
          <p className="text-lg font-bold">{league.tierName} tier</p>
          <p className="text-ink-soft">The week ends in {timeUntil(league.resetsAt)}.</p>
        </div>
      </header>
      <Tabs board="league" />
      {league.joined ? (
        <>
          <p className="text-ink-soft">
            You are {league.myRank} of {league.size} this week.
            {league.promote > 0 && ` The top ${league.promote} move up to ${tierName(league.tier + 1)}.`}
          </p>
          <CohortList league={league} />
        </>
      ) : (
        <p className="rounded-3xl border-2 border-dashed border-line p-8 text-center text-ink-soft">
          Join by earning XP this week. Finish a lesson to take a seat in a {league.tierName} league of up to 30
          learners.
        </p>
      )}
    </div>
  );
}
