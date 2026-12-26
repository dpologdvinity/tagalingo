/**
 * Rewards: gems earned by a lesson, the header balance, streak freezes covering a missed day, daily
 * quests and the shop. State is set up in SQL where the flow would otherwise need days to pass.
 */
import { expect, test } from "@playwright/test";
import { finishFirstLesson, localDay, query, signUpFreshLearner } from "./helpers";

test.describe("rewards", () => {
  test("a new learner earns gems for the first lesson", async ({ page }) => {
    await signUpFreshLearner(page);
    await finishFirstLesson(page);
    await expect(page.getByText("+5 gems")).toBeVisible();
    await page.getByRole("link", { name: "Continue" }).click();
    await page.waitForURL("**/learn");
    await expect(page.getByRole("link", { name: /\d+ gems, open the shop/ })).toBeVisible();
  });

  test("a streak freeze covers a missed day", async ({ page }) => {
    const email = await signUpFreshLearner(page);
    const twoDaysAgo = await localDay(email, 2);
    await query(
      `update "User" set "currentStreak" = 3, "longestStreak" = 3, "lastStreakDay" = $2, "streakFreezes" = 1 where email = $1`,
      [email, twoDaysAgo],
    );
    await page.goto("/learn");
    await expect(
      page.getByRole("status").filter({ hasText: "A streak freeze saved your 3-day streak yesterday" }),
    ).toBeVisible();
    await expect(page.getByTitle("3-day streak").first()).toBeVisible();

    await page.goto("/profile");
    await expect(page.getByTitle(`${await localDay(email, 1)}: streak freeze`)).toBeVisible();
  });
});
