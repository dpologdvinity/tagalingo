"use client";
/**
 * Learner stat widgets: streak, hearts (with a live refill countdown), XP and the daily-goal ring.
 */
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useSyncExternalStore } from "react";
import { freezeCount } from "@/lib/game/shop";
import type { LearnerStats } from "@/server/learner";
import { BoltIcon, FreezeIcon, GemIcon, HeartIcon, SunIcon } from "./icons";

function formatCountdown(ms: number) {
  const total = Math.max(0, Math.ceil(ms / 1000));
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${String(s).padStart(2, "0")}`;
}

/** A once-per-second clock as an external store (whole seconds, so snapshots are stable). */
function subscribeToClock(onTick: () => void) {
  const id = setInterval(onTick, 1000);
  return () => clearInterval(id);
}
const clockSnapshot = () => Math.floor(Date.now() / 1000);
const serverClockSnapshot = () => null;

/** Live "m:ss" until the next heart; refreshes the page data when it arrives. */
export function useHeartCountdown(nextHeartAt: string | null) {
  const router = useRouter();
  const nowSec = useSyncExternalStore(subscribeToClock, clockSnapshot, serverClockSnapshot);
  const remaining = nextHeartAt && nowSec !== null ? new Date(nextHeartAt).getTime() - nowSec * 1000 : null;
  const arrived = remaining !== null && remaining <= 0;
  useEffect(() => {
    if (arrived) router.refresh();
  }, [arrived, router]);
  return remaining === null ? null : formatCountdown(remaining);
}

/**
 * Milliseconds left in a Double XP window (null before the first client tick or with no window).
 * Refreshes the page data when it runs out, so the chip and the shop drop it.
 */
export function useBoostRemaining(until: string | null): number | null {
  const router = useRouter();
  const nowSec = useSyncExternalStore(subscribeToClock, clockSnapshot, serverClockSnapshot);
  const remaining = until && nowSec !== null ? new Date(until).getTime() - nowSec * 1000 : null;
  const over = remaining !== null && remaining <= 0;
  useEffect(() => {
    if (over) router.refresh();
  }, [over, router]);
  return remaining === null ? null : Math.max(0, remaining);
}

/** Whole minutes left, rounded up, as words for assistive tech ("12 minutes left"). */
export function minutesLeft(ms: number): string {
  const m = Math.max(1, Math.ceil(ms / 60_000));
  return `${m} minute${m === 1 ? "" : "s"} left`;
}

/**
 * "2× XP · 12:34" while a boost runs. The seconds tick for sighted users only (aria-hidden); the
 * accessible name changes once a minute and the chip is not a live region, so a screen reader is
 * not interrupted every second.
 */
export function BoostChip({ until, link = true }: { until: string; link?: boolean }) {
  const remaining = useBoostRemaining(until);
  if (remaining !== null && remaining <= 0) return null;
  const label = `Double XP boost${remaining === null ? "" : `, ${minutesLeft(remaining)}`}`;
  const className =
    "inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full bg-mango-soft px-2 py-0.5 text-sm text-mango-fg sm:px-2.5 sm:text-base";
  const inner = (
    <>
      <BoltIcon size={18} className="hidden text-mango sm:block" />
      <span aria-hidden>2× XP{remaining === null ? "" : ` · ${formatCountdown(remaining)}`}</span>
    </>
  );
  // On /shop the chip sits beside the item, so it is plain text there rather than a second link to /shop.
  return link ? (
    <Link href="/shop" aria-label={label} title={label} className={className}>
      {inner}
    </Link>
  ) : (
    <span role="img" aria-label={label} className={className}>
      {inner}
    </span>
  );
}

export function StatStrip({ stats }: { stats: LearnerStats }) {
  const countdown = useHeartCountdown(stats.nextHeartAt);
  const streakLabel = `${stats.streak}-day streak${stats.streakFreezes > 0 ? `, ${freezeCount(stats.streakFreezes)}` : ""}`;
  return (
    <div className="flex items-center gap-2.5 text-base font-bold sm:gap-4 sm:text-lg">
      {stats.xpBoostUntil && <BoostChip until={stats.xpBoostUntil} />}
      <span className="inline-flex items-center gap-1.5 text-mango-fg" title={streakLabel}>
        <SunIcon size={24} className={stats.streakSafeToday ? "text-mango" : "text-line"} />
        <span className={stats.streakSafeToday ? "" : "text-ink-soft"}>{stats.streak}</span>
        <span className="sr-only">
          day streak{stats.streakFreezes > 0 ? `, ${freezeCount(stats.streakFreezes)}` : ""}
        </span>
        {stats.streakFreezes > 0 && (
          <span className="inline-flex items-center gap-0.5 text-sm text-lagoon-fg" aria-hidden>
            <FreezeIcon size={16} className="text-lagoon-bright" />
            {stats.streakFreezes}
          </span>
        )}
      </span>
      <span
        className="inline-flex items-center gap-1.5 text-gumamela-fg"
        title={countdown ? `Next heart in ${countdown}` : "Hearts full"}
      >
        <HeartIcon size={22} />
        {stats.hearts}
        <span className="sr-only">hearts{countdown ? `, next in ${countdown}` : ""}</span>
        {countdown && <span className="hidden text-sm font-normal text-ink-soft sm:inline">+1 in {countdown}</span>}
      </span>
      <span className="inline-flex items-center gap-1 text-lagoon-fg" title="Total XP">
        <BoltIcon size={22} className="text-mango" />
        {stats.totalXp.toLocaleString()}
        <span className="sr-only">XP</span>
      </span>
      <Link
        href="/shop"
        aria-label={`${stats.gems.toLocaleString()} gems, open the shop`}
        title="Gems: open the shop"
        className="inline-flex items-center gap-1 rounded-lg text-lagoon-fg hover:underline"
      >
        <GemIcon size={22} className="text-lagoon-bright" />
        {stats.gems.toLocaleString()}
      </Link>
    </div>
  );
}

/** Ring that fills with today's XP toward the daily goal. */
export function GoalRing({ xp, goal, size = 88 }: { xp: number; goal: number; size?: number }) {
  const r = size / 2 - 7;
  const c = 2 * Math.PI * r;
  const progress = Math.min(1, goal > 0 ? xp / goal : 0);
  const done = progress >= 1;
  return (
    <div className="relative inline-flex" style={{ width: size, height: size }}>
      <svg width={size} height={size} className="-rotate-90" aria-hidden>
        <circle cx={size / 2} cy={size / 2} r={r} stroke="var(--color-line)" strokeWidth="10" fill="none" />
        <circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          stroke={done ? "var(--color-mango)" : "var(--color-lagoon-bright)"}
          strokeWidth="10"
          strokeLinecap="round"
          fill="none"
          strokeDasharray={c}
          strokeDashoffset={c * (1 - progress)}
          style={{ transition: "stroke-dashoffset 600ms ease-out" }}
        />
      </svg>
      <span className="absolute inset-0 flex flex-col items-center justify-center leading-none">
        <span className="font-display" style={{ fontSize: size * 0.24 }}>
          {xp}
        </span>
        <span className="text-ink-soft" style={{ fontSize: Math.max(10, size * 0.13) }}>
          of {goal}
        </span>
      </span>
    </div>
  );
}
