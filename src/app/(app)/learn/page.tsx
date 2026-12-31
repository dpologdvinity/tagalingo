import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { GoalRing } from "@/components/stats";
import { ButtonLink } from "@/components/ui";
import { getChallengeCard } from "@/server/challenge";
import { getPathForUser } from "@/server/course";
import { getLearnerStats } from "@/server/learner";
import { getDueReviewIds } from "@/server/review";
import { getMonthlyChallenge } from "@/server/monthly";
import { getDailyQuests } from "@/server/quests";
import { listStories, unreadOpenStories } from "@/server/stories";
import { requireUser } from "@/server/session";
import { MonthlyChallenge } from "./monthly-challenge";
import { QuestsPanel } from "./quests-panel";
import { SkillPath } from "./skill-path";
import { StreakNotice } from "./streak-notice";

export const metadata: Metadata = { title: "Learn" };

export default async function LearnPage() {
  const user = await requireUser();
  // First run after sign-up (or a closed tab): the onboarding questions come before the path.
  if (!user.onboardedAt) redirect("/onboarding");
  const [path, stats, due, quests, challenge, monthly, stories] = await Promise.all([
    getPathForUser(user.id),
    getLearnerStats(user),
    getDueReviewIds(user.id),
    getDailyQuests(user),
    getChallengeCard(user.id),
    getMonthlyChallenge(user),
    listStories(user.id),
  ]);
  const unread = unreadOpenStories(stories);
  const readable = stories.some((u) => u.stories.some((s) => s.state !== "locked"));
  if (!path) {
    return (
      <div className="rounded-3xl border-2 border-dashed border-line p-8 text-center">
        <h1 className="font-display text-2xl">No course loaded yet</h1>
        <p className="mt-2 text-ink-soft">
          Run <code className="rounded bg-surface px-1.5 py-0.5">npm run db:seed</code> to load the Tagalog course.
        </p>
      </div>
    );
  }
  return (
    <>
      <h1 className="sr-only">{path.courseTitle}</h1>
      {stats.streakNotice && <StreakNotice notice={stats.streakNotice} streak={stats.streak} />}
      {/* On narrow screens the side column is hidden, so the daily goal lives at the top of the path. */}
      <section
        aria-label="Daily goal"
        className="mb-6 flex items-center gap-4 rounded-3xl border-2 border-line bg-surface p-4 xl:hidden"
      >
        <GoalRing xp={stats.todayXp} goal={stats.dailyGoalXp} size={64} />
        <p>
          <strong className="block font-display text-lg">Daily goal</strong>
          <span className="text-ink-soft">
            {stats.todayXp >= stats.dailyGoalXp
              ? "Done for today. Magaling!"
              : `${stats.dailyGoalXp - stats.todayXp} XP to go today.`}
          </span>
        </p>
      </section>
      <QuestsPanel quests={quests} soundEffects={user.soundEffects} />
      <MonthlyChallenge challenge={monthly} username={user.username} />
      <section
        aria-labelledby="spaced-review"
        className="mb-6 flex flex-wrap items-center justify-between gap-3 rounded-3xl border-2 border-line bg-surface p-4"
      >
        <div>
          <h2 id="spaced-review" className="font-display text-xl">
            Spaced review
          </h2>
          <p className="text-ink-soft">
            {due.length === 0 ? "Nothing due yet." : `${due.length} ${due.length === 1 ? "exercise" : "exercises"} due`}
          </p>
        </div>
        {due.length > 0 && <ButtonLink href="/practice?review=due">Review now</ButtonLink>}
      </section>
      <section
        aria-labelledby="speed-round"
        className="mb-6 flex flex-wrap items-center justify-between gap-3 rounded-3xl border-2 border-line bg-surface p-4"
      >
        <div>
          <h2 id="speed-round" className="font-display text-xl">
            Speed round
          </h2>
          <p className="text-ink-soft">
            {challenge.canPlay
              ? `Match words in ${challenge.seconds} seconds.${challenge.best > 0 ? ` Your best: ${challenge.best}.` : ""}`
              : "Learn a few more words to unlock it."}
          </p>
        </div>
        {challenge.canPlay && <ButtonLink href="/practice/challenge">Play</ButtonLink>}
      </section>
      <section
        aria-labelledby="stories"
        className="mb-6 flex flex-wrap items-center justify-between gap-3 rounded-3xl border-2 border-line bg-surface p-4"
      >
        <div>
          <h2 id="stories" className="font-display text-xl">
            Stories
          </h2>
          <p className="text-ink-soft">
            {unread > 0
              ? `${unread} new ${unread === 1 ? "story" : "stories"} to read.`
              : readable
                ? "Read a story again, or finish a unit’s first lesson for the next one."
                : "Finish your first lesson to open the first story."}
          </p>
        </div>
        <ButtonLink href="/stories" variant={unread > 0 ? "primary" : "secondary"}>
          {unread > 0 ? "Read" : "See stories"}
        </ButtonLink>
      </section>
      <SkillPath path={path} />
    </>
  );
}
