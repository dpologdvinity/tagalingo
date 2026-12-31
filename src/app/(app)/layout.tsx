/**
 * Signed-in app frame: navigation, the stat strip and (on wide screens) a side column with the
 * daily goal and league position. Every page below this is per-learner and rendered dynamically.
 * Rendering the frame also settles any finished league week (see `server/league`) and, once, shows
 * the learner what it did to their tier. A learner whose email isn't confirmed sees a dismissible
 * banner, unless this deployment can't send email or it is the shared demo account.
 */
import { cookies } from "next/headers";
import Link from "next/link";
import { BottomNav, SideNav } from "@/components/app-nav";
import { LeagueResultCard } from "@/components/league-result-card";
import { StatStrip } from "@/components/stats";
import { Tala } from "@/components/tala";
import { VerifyEmailBanner } from "@/components/verify-email-banner";
import { DEMO_ACCOUNT } from "@/lib/demo";
import { VERIFY_BANNER_COOKIE } from "@/lib/email/verify-banner";
import { emailDeliverable } from "@/server/email";
import { getLearnerStats } from "@/server/learner";
import { getLeagueView, getUnseenLeagueResult } from "@/server/league";
import { requireUser } from "@/server/session";
import { SidePanel } from "./side-panel";

export default async function AppLayout({ children }: LayoutProps<"/">) {
  const user = await requireUser();
  const stats = await getLearnerStats(user);
  await getLeagueView(user.id); // settles a finished week before its result is read
  const leagueResult = await getUnseenLeagueResult(user.id);
  const showVerifyBanner =
    !user.emailVerified &&
    user.email !== DEMO_ACCOUNT.email &&
    emailDeliverable() &&
    (await cookies()).get(VERIFY_BANNER_COOKIE)?.value !== "1";
  return (
    <div className="flex min-h-screen">
      <SideNav isReviewer={stats.isReviewer} />
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-10 flex items-center justify-between border-b-2 border-line bg-surface/95 px-4 py-3 backdrop-blur lg:justify-end lg:border-none lg:bg-transparent lg:px-8 lg:backdrop-blur-none">
          <Link href="/learn" className="lg:hidden" aria-label="Tagalingo home">
            <Tala size={34} />
          </Link>
          <StatStrip stats={stats} />
        </header>
        <div className="flex flex-1 justify-center gap-10 px-4 pb-28 pt-4 lg:px-8 lg:pb-12">
          <main className="w-full max-w-xl min-w-0">
            {showVerifyBanner && <VerifyEmailBanner email={user.email} />}
            {leagueResult && <LeagueResultCard result={leagueResult} />}
            {children}
          </main>
          <aside className="hidden w-80 shrink-0 xl:block">
            <SidePanel userId={user.id} stats={stats} />
          </aside>
        </div>
      </div>
      <BottomNav isReviewer={stats.isReviewer} />
    </div>
  );
}
