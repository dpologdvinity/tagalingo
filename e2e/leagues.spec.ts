/**
 * Tiered weekly leagues: a fresh learner joins a cohort with their first XP, and a finished week is
 * settled on their next visit into a promotion card (with the gems and tier it records).
 */
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { finishFirstLesson, query, seedLeagueWeek, signUpFreshLearner, userIdOf } from "./helpers";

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
    const me = page.getByRole("listitem").filter({ hasText: "(you)" });
    await expect(me).toHaveAttribute("aria-current", "true");
    await expect(me).toContainText("XP");
    // Other learners of the same run share the Bronze cohort, so only the shape of the line is stable.
    await expect(page.getByText(/You are \d+ of \d+ this week/)).toBeVisible();
  });

  test("shows promotion and demotion zones in a full cohort", async ({ page }) => {
    const email = await signUpFreshLearner(page);
    const userId = await userIdOf(email);
    await query(`update "User" set "leagueTier" = 1 where id = $1`, [userId]);
    // 13 learners: the top 6 move up, the bottom 3 drop, and this learner is last.
    await seedLeagueWeek({
      userId,
      weeksAgo: 0,
      tier: 1,
      xp: 5,
      rivalXps: Array.from({ length: 12 }, (_, i) => 10 + i * 10),
    });

    await page.goto("/leaderboard");
    await expect(page.getByText("Silver tier")).toBeVisible();
    await expect(page.getByRole("heading", { name: /Promotion zone: the top 6 move up to Gold/ })).toBeVisible();
    await expect(page.getByRole("heading", { name: /Safe zone: you stay in Silver/ })).toBeVisible();
    const demotion = page.getByRole("region", { name: /Demotion zone: the bottom 3 drop to Bronze/ });
    await expect(demotion.getByRole("listitem").filter({ hasText: "(you)" })).toHaveAttribute("aria-current", "true");
    await expect(demotion.getByRole("listitem")).toHaveCount(3);
    await expectNoViolations(page, "league page");

    await page.getByRole("link", { name: "All learners" }).click();
    await expect(page.getByRole("list", { name: "All learners this week" })).toBeVisible();
  });

  test("a finished week settles into a promotion card, shown once", async ({ page }) => {
    const email = await signUpFreshLearner(page);
    const userId = await userIdOf(email);
    // Two weeks back is always past the settlement grace period, whenever this test runs.
    await seedLeagueWeek({ userId, weeksAgo: 2, tier: 0, xp: 60, rivalXps: [20] });

    await page.goto("/learn");
    const card = page.getByTestId("league-result");
    await expect(card.getByText("Promoted to Silver!")).toBeVisible();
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
