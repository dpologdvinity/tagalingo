/**
 * League building blocks shared by the league page, the side panel and the result card: the tier badge
 * and one ranked row. Text never sits on a tier colour; the badge is decorative and the tier's name is
 * always written next to it.
 */
import Link from "next/link";
import { Avatar } from "@/components/ui";
import { tierColor } from "@/lib/game/league";
import type { LeagueRow } from "@/server/league";

/** A cut-gem badge in the tier's colour. Decorative (aria-hidden): the name is always printed beside it. */
export function TierBadge({ tier, size = 48 }: { tier: number; size?: number }) {
  return (
    <svg aria-hidden width={size} height={size} viewBox="0 0 24 24" className="shrink-0" data-tier={tier}>
      <path
        d="M7 3h10l5 6-10 12L2 9l5-6z"
        fill={tierColor(tier)}
        stroke="var(--color-ink)"
        strokeWidth="1.2"
        strokeLinejoin="round"
      />
      <path
        d="M2 9h20M9 9l3 12 3-12-2-6M11 3 9 9"
        stroke="var(--color-ink)"
        strokeOpacity="0.45"
        strokeWidth="1"
        fill="none"
      />
    </svg>
  );
}

const PODIUM = ["bg-mango text-ink-on-fill", "bg-podium-silver text-ink-on-fill", "bg-podium-bronze text-ink-on-fill"];

/** One learner in the cohort table. The learner's own row carries `aria-current`. */
export function LeagueRowItem({ row }: { row: LeagueRow }) {
  return (
    <li
      className={`flex items-center gap-3 rounded-2xl px-3 py-2.5 sm:gap-4 ${row.isMe ? "bg-lagoon-soft ring-2 ring-lagoon-bright" : ""}`}
      aria-current={row.isMe ? "true" : undefined}
    >
      <span
        className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full font-bold ${
          row.rank <= 3 ? PODIUM[row.rank - 1] : "text-ink-soft"
        }`}
      >
        <span className="sr-only">Place </span>
        {row.rank}
      </span>
      <Avatar name={row.name} hue={row.avatarHue} size={44} />
      <span className="min-w-0 flex-1 truncate text-lg font-bold">
        {row.username && !row.isMe ? (
          <Link href={`/u/${row.username}`} className="hover:underline">
            {row.name}
          </Link>
        ) : row.isMe ? (
          `${row.name} (you)`
        ) : (
          row.name
        )}
      </span>
      <span className="shrink-0 font-bold text-ink-soft">{row.xp} XP</span>
    </li>
  );
}
