/**
 * Tiered weekly leagues: a fresh learner joins a cohort with their first XP, and a finished week is
 * settled on their next visit into a promotion card (with the gems and tier it records).
 */
import { randomUUID } from "node:crypto";
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { finishFirstLesson, query, signUpFreshLearner } from "./helpers";

const DAY = 86_400_000;

/** Fails with the offending rules and elements if axe finds a WCAG 2.2 A/AA violation on the page. */
async function expectNoViolations(page: Page, label: string) {
  const { violations } = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
    .analyze();
  expect(
    violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`),
    `${label} has accessibility violations`,
  ).toEqual([]);
}
/** Monday 00:00 UTC of the week containing `d`. */
function mondayOf(d: Date): Date {
  const start = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
  start.setUTCDate(start.getUTCDate() - ((start.getUTCDay() + 6) % 7));
  return start;
}

test.describe("leagues", () => {
  test("a fresh learner joins a cohort by earning XP", async ({ page }) => {
    await signUpFreshLearner(page);
    await page.goto("/leaderboard");
    await expect(page.getByRole("heading", { level: 1, name: "Barkada League" })).toBeVisible();
    await expect(page.getByText("Bronze tier")).toBeVisible();
    await expect(page.getByText(/Join by earning XP this week/)).toBeVisible();

    await page.goto("/learn");
    await finishFirstLesson(page);
    await page.goto("/leaderboard");
    const standings = page.getByRole("list", { name: "Bronze League standings" });
    const me = standings.getByRole("listitem").filter({ hasText: "(you)" });
    await expect(me).toHaveAttribute("aria-current", "true");
    await expect(me).toContainText("XP");
    // Other learners of the same run share the Bronze cohort, so only the shape of the line is stable.
    await expect(page.getByText(/You are \d+ of \d+ this week/)).toBeVisible();
  });

  test("the demo learner shares a Silver cohort with rivals and sees the zones", async ({ page }) => {
    await page.goto("/login");
    await page.getByRole("button", { name: "Try the demo account" }).click();
    await page.waitForURL("**/learn");
    await page.goto("/leaderboard");
    await expect(page.getByText("Silver tier")).toBeVisible();
    const standings = page.getByRole("list", { name: "Silver League standings" });
    await expect(standings.getByRole("listitem").filter({ hasText: "Demo Learner (you)" })).toHaveAttribute(
      "aria-current",
      "true",
    );
    await expect(standings.getByText(/Promotion zone: the top 7 move up to Gold/)).toBeVisible();
    await expect(standings.getByText(/Demotion zone: the bottom 5 drop to Bronze/)).toBeVisible();

    await expectNoViolations(page, "league page");

    await page.getByRole("link", { name: "All learners" }).click();
    await expect(page.getByRole("list", { name: "All learners this week" })).toBeVisible();
  });

  test("a finished week settles into a promotion card, shown once", async ({ page }) => {
    const email = await signUpFreshLearner(page);
    const [{ id: userId }] = await query<{ id: string }>(`select id from "User" where email = $1`, [email]);
    const lastWeek = mondayOf(new Date(Date.now() - 7 * DAY));
    const week = lastWeek.toISOString().slice(0, 10);
    const rivalId = `rival-${randomUUID()}`;
    const cohortId = `cohort-${randomUUID()}`;
    await query(`insert into "User" (id, email, name, "passwordHash") values ($1, $2, 'Last Week Rival', 'x')`, [
      rivalId,
      `${rivalId}@example.test`,
    ]);
    await query(`insert into "LeagueCohort" (id, week, tier, size) values ($1, $2, 0, 2)`, [cohortId, week]);
    for (const [id, xp] of [
      [userId, 60],
      [rivalId, 20],
    ] as const) {
      await query(`insert into "LeagueMembership" ("userId", week, tier, "cohortId") values ($1, $2, 0, $3)`, [
        id,
        week,
        cohortId,
      ]);
      await query(
        `insert into "XpEvent" (id, "userId", amount, reason, "createdAt") values ($1, $2, $3, 'lesson', $4)`,
        [randomUUID(), id, xp, new Date(lastWeek.getTime() + 2 * DAY)],
      );
    }

    await page.goto("/learn");
    const card = page.getByTestId("league-result");
    await expect(card.getByRole("heading", { name: "Promoted to Silver!" })).toBeVisible();
    await expect(card).toContainText("you finished 1st of 2");
    const [row] = await query<{ leagueTier: number }>(`select "leagueTier" from "User" where id = $1`, [userId]);
    expect(row.leagueTier).toBe(1);

    await page.waitForLoadState("load");
    await expectNoViolations(page, "result card");
    await page.getByRole("button", { name: "Got it" }).click();
    await expect(card).toHaveCount(0);
    await page.reload();
    await expect(page.getByTestId("league-result")).toHaveCount(0);
  });
});
