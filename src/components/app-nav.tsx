"use client";
/** Primary navigation: a left rail on desktop and a bottom tab bar on mobile. */
import Link from "next/link";
import { usePathname } from "next/navigation";
import type { Route } from "next";
import { Logo } from "./tala";
import {
  BookIcon,
  ChatIcon,
  PathIcon,
  PencilIcon,
  StarIcon,
  StoryIcon,
  TrophyIcon,
  UserIcon,
  UsersIcon,
} from "./icons";

type Item = { href: Route; label: string; icon: typeof PathIcon };

/**
 * `wide` adds the Stories, Words and Friends entries: the left rail has room for them, but more tabs would crowd
 * the 390px bottom bar, so on mobile Stories is reached from Learn, Words from Grammar and Profile, and Friends
 * from League and Profile.
 */
function items(isReviewer: boolean, wide = false): Item[] {
  const base: Item[] = [
    { href: "/learn", label: "Learn", icon: PathIcon },
    ...(wide ? [{ href: "/stories" as const, label: "Stories", icon: StoryIcon }] : []),
    { href: "/leaderboard", label: "League", icon: TrophyIcon },
    ...(wide ? [{ href: "/friends" as const, label: "Friends", icon: UsersIcon }] : []),
    { href: "/chat", label: "Chat", icon: ChatIcon },
    { href: "/grammar", label: "Grammar", icon: BookIcon },
    ...(wide ? [{ href: "/words" as const, label: "Words", icon: StarIcon }] : []),
    { href: "/profile", label: "Profile", icon: UserIcon },
  ];
  return isReviewer ? [...base, { href: "/studio", label: "Studio", icon: PencilIcon }] : base;
}

export function SideNav({ isReviewer }: { isReviewer: boolean }) {
  const pathname = usePathname();
  return (
    <div className="hidden w-60 shrink-0 border-r-2 border-line bg-surface lg:block">
      <nav aria-label="Main" className="sticky top-0 flex h-screen flex-col gap-2 px-4 py-6">
        <Link href="/learn" className="mb-6 px-2" aria-label="Tagalingo home">
          <Logo />
        </Link>
        {items(isReviewer, true).map(({ href, label, icon: Icon }) => {
          // Profiles of other learners (/u/...) belong to Friends.
          const active =
            pathname === href || pathname.startsWith(`${href}/`) || (href === "/friends" && pathname.startsWith("/u/"));
          return (
            <Link
              key={href}
              href={href}
              aria-current={active ? "page" : undefined}
              className={`flex items-center gap-3 rounded-2xl border-2 px-3 py-2.5 font-bold ${
                active
                  ? "border-lagoon-bright bg-lagoon-soft text-lagoon-fg"
                  : "border-transparent text-ink-soft hover:bg-seaglass"
              }`}
            >
              <Icon size={26} />
              {label}
            </Link>
          );
        })}
      </nav>
    </div>
  );
}

export function BottomNav({ isReviewer }: { isReviewer: boolean }) {
  const pathname = usePathname();
  return (
    <nav
      aria-label="Main"
      className="fixed inset-x-0 bottom-0 z-20 flex border-t-2 border-line bg-surface pb-[env(safe-area-inset-bottom)] lg:hidden"
    >
      {items(isReviewer).map(({ href, label, icon: Icon }) => {
        // Stories, Words and Friends have no tab of their own on mobile; Learn, Grammar and League are where they
        // are reached from.
        const active =
          pathname === href ||
          pathname.startsWith(`${href}/`) ||
          (href === "/learn" && pathname === "/stories") ||
          (href === "/grammar" && pathname === "/words") ||
          (href === "/leaderboard" && (pathname === "/friends" || pathname.startsWith("/u/")));
        return (
          <Link
            key={href}
            href={href}
            aria-current={active ? "page" : undefined}
            className={`flex flex-1 flex-col items-center gap-0.5 py-2 text-xs font-bold ${active ? "text-lagoon-fg" : "text-ink-soft"}`}
          >
            <Icon size={26} />
            {label}
          </Link>
        );
      })}
    </nav>
  );
}
