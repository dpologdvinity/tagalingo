import type { Metadata } from "next";
import Link from "next/link";
import { db } from "@/lib/db";
import { getEnv } from "@/lib/env";
import { DEMO_ACCOUNT } from "@/lib/demo";
import { featuredAchievements } from "@/lib/game/achievements";
import { addDays, dayKey } from "@/lib/game/streak";
import { BoltIcon, StarIcon, SunIcon, TrophyIcon } from "@/components/icons";
import { AchievementCard } from "@/components/achievement-card";
import { Avatar, Card } from "@/components/ui";
import { getAchievements } from "@/server/achievements";
import { getLearnerStats } from "@/server/learner";
import { reminderSettings } from "@/server/reminders";
import { emailDeliverable } from "@/server/email";
import { requireUser } from "@/server/session";
import { logoutAction } from "@/app/actions/auth";
import { parseTheme } from "@/lib/theme";
import { AccountSection } from "./account-section";
import { EmailSettings } from "./email-settings";
import { ReminderSettings } from "./reminder-settings";
import { SettingsForm } from "./settings-form";

export const metadata: Metadata = { title: "Profile" };

const WEEKS = 12;

/** 12-week activity calendar, Monday-first columns, shaded by XP earned that day. */
function ActivityCalendar({
  days,
  frozen,
  today,
}: {
  days: Map<string, number>;
  frozen: ReadonlySet<string>;
  today: string;
}) {
  // Start on the Monday 11 weeks before this week's Monday.
  const weekday = (new Date(`${today}T00:00:00Z`).getUTCDay() + 6) % 7;
  const start = addDays(today, -weekday - (WEEKS - 1) * 7);
  const cols = Array.from({ length: WEEKS }, (_, w) => Array.from({ length: 7 }, (_, d) => addDays(start, w * 7 + d)));
  const shade = (xp: number) =>
    xp === 0
      ? "bg-line/60"
      : xp < 15
        ? "bg-mango-soft"
        : xp < 30
          ? "bg-mango/60"
          : xp < 45
            ? "bg-mango"
            : "bg-mango-deep";
  // Only days the grid shows count: the query reaches a day further back than its first cell.
  const shown = (day: string) => day >= start && day <= today;
  const activeDays = [...days].filter(([day, xp]) => xp > 0 && shown(day)).length;
  const frozenDays = [...frozen].filter(shown).length;
  return (
    <figure>
      <div
        className="flex gap-1"
        role="img"
        aria-label={`Activity calendar: ${activeDays} active days in the last ${WEEKS} weeks${
          frozenDays > 0 ? `, ${frozenDays} day${frozenDays === 1 ? "" : "s"} saved by a streak freeze` : ""
        }`}
      >
        {cols.map((col, i) => (
          <div key={i} className="flex flex-1 flex-col gap-1">
            {col.map((day) => (
              <span
                key={day}
                title={
                  day > today
                    ? undefined
                    : frozen.has(day)
                      ? `${day}: streak freeze`
                      : `${day}: ${days.get(day) ?? 0} XP`
                }
                className={`aspect-square rounded-[4px] ${
                  day > today ? "bg-transparent" : frozen.has(day) ? "bg-lagoon-bright" : shade(days.get(day) ?? 0)
                } ${day === today ? "ring-2 ring-lagoon-bright" : ""}`}
              />
            ))}
          </div>
        ))}
      </div>
      <figcaption className="mt-2 text-sm text-ink-soft">
        {activeDays} active day{activeDays === 1 ? "" : "s"} in the last {WEEKS} weeks
      </figcaption>
      <ul className="mt-2 flex gap-4 text-sm text-ink-soft" aria-label="Calendar legend">
        <li className="inline-flex items-center gap-1.5">
          <span aria-hidden className="size-3 rounded-[3px] bg-mango" />
          XP earned
        </li>
        <li className="inline-flex items-center gap-1.5">
          <span aria-hidden className="size-3 rounded-[3px] bg-lagoon-bright" />
          Saved by a streak freeze
        </li>
      </ul>
    </figure>
  );
}

export default async function ProfilePage() {
  const user = await requireUser();
  const today = dayKey(new Date(), user.timezone);
  // Reminders exist only when the VAPID keys are set; otherwise the card is left out. The shared demo account gets
  // an explanation instead, and never sees the devices other visitors turned reminders on in.
  const vapid = getEnv().VAPID;
  const isDemo = user.email === DEMO_ACCOUNT.email;
  const [stats, activity, frozenRows, lessonsDone, achievements, reminders] = await Promise.all([
    getLearnerStats(user),
    db.dailyActivity.findMany({ where: { userId: user.id, day: { gte: addDays(today, -WEEKS * 7) } } }),
    db.streakFreezeUse.findMany({
      where: { userId: user.id, day: { gte: addDays(today, -WEEKS * 7) } },
      select: { day: true },
    }),
    db.lessonProgress.count({ where: { userId: user.id, source: "PLAYED" } }),
    getAchievements(user.id),
    vapid && !isDemo ? reminderSettings(user.id) : null,
  ]);
  const timezones = Intl.supportedValuesOf("timeZone");

  const tiles = [
    { icon: SunIcon, color: "text-mango", value: stats.streak, label: "Day streak" },
    { icon: StarIcon, color: "text-mango-fg", value: user.longestStreak, label: "Longest streak" },
    { icon: BoltIcon, color: "text-mango", value: stats.totalXp.toLocaleString(), label: "Total XP" },
    { icon: TrophyIcon, color: "text-lagoon-fg", value: lessonsDone, label: "Lessons finished" },
  ];

  return (
    <div className="space-y-6">
      <header className="flex items-center gap-4">
        <Avatar name={user.name} hue={user.avatarHue} size={72} />
        <div className="min-w-0">
          <h1 className="truncate font-display text-4xl">{user.name}</h1>
          {user.username && <p className="truncate text-ink-soft">@{user.username}</p>}
          <p className="text-ink-soft">
            Learning since {user.createdAt.toLocaleDateString("en", { month: "long", year: "numeric" })}
          </p>
        </div>
      </header>

      {user.username && (
        <p className="flex gap-6 font-bold text-lagoon-fg">
          <Link href={`/u/${user.username}`} className="hover:underline">
            View public profile
          </Link>
          <Link href="/friends" className="hover:underline">
            Find friends
          </Link>
        </p>
      )}

      <dl className="grid grid-cols-2 gap-3">
        {tiles.map(({ icon: Icon, color, value, label }) => (
          // A <dl> group may only hold <dt>/<dd>: the icon sits inside the <dt>, positioned against
          // the tile, and flex-col-reverse shows the value above its label.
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
      </dl>

      <Card>
        <h2 className="mb-3 font-display text-2xl">Your days</h2>
        <ActivityCalendar
          days={new Map(activity.map((a) => [a.day, a.xp]))}
          frozen={new Set(frozenRows.map((r) => r.day))}
          today={today}
        />
      </Card>

      <Card>
        <div className="flex items-baseline justify-between gap-3">
          <h2 className="font-display text-2xl">Words</h2>
          <Link href="/words" className="font-bold text-lagoon-fg hover:underline">
            See your words
          </Link>
        </div>
      </Card>

      <Card>
        <div className="mb-3 flex items-baseline justify-between gap-3">
          <h2 className="font-display text-2xl">Achievements</h2>
          <Link href="/achievements" className="font-bold text-lagoon-fg hover:underline">
            See all
          </Link>
        </div>
        <ul className="grid gap-3">
          {featuredAchievements(achievements, 3).map((a) => (
            <AchievementCard key={a.key} a={a} timeZone={user.timezone} />
          ))}
        </ul>
      </Card>

      <Card>
        <h2 className="mb-4 font-display text-2xl">Settings</h2>
        <SettingsForm
          name={user.name}
          username={user.username}
          profilePrivate={user.profilePrivate}
          dailyGoalXp={user.dailyGoalXp}
          timezone={user.timezone}
          timezones={timezones}
          soundEffects={user.soundEffects}
          theme={parseTheme(user.theme)}
        />
      </Card>

      {vapid && (
        <Card>
          <h2 className="mb-3 font-display text-2xl">Reminders</h2>
          <ReminderSettings
            publicKey={vapid.publicKey}
            minutes={reminders?.minutes ?? user.reminderMinutes}
            savedEndpoints={reminders?.endpoints ?? []}
            isDemo={isDemo}
            timezone={user.timezone}
          />
        </Card>
      )}

      <Card>
        <h2 className="mb-3 font-display text-2xl">Email</h2>
        <EmailSettings
          email={user.email}
          verified={Boolean(user.emailVerified)}
          deliverable={emailDeliverable()}
          isDemo={isDemo}
        />
      </Card>

      <AccountSection email={user.email} isDemo={isDemo} />

      <form action={logoutAction}>
        <button type="submit" className="font-bold text-gumamela-fg hover:underline">
          Log out
        </button>
      </form>

      <p className="flex gap-6 text-sm font-bold text-lagoon-fg">
        <Link href="/privacy" className="hover:underline">
          Privacy policy
        </Link>
        <Link href="/terms" className="hover:underline">
          Terms
        </Link>
      </p>
    </div>
  );
}
