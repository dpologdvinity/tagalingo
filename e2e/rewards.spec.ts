/**
 * Rewards: gems earned by a lesson, the header balance, streak freezes covering a missed day, daily
 * quests and the shop. State is set up in SQL where the flow would otherwise need days to pass.
 */
import { expect, test } from "@playwright/test";
import { finishFirstLesson, grantGems, localDay, query, signUpFreshLearner } from "./helpers";

test.describe("rewards", () => {
  test("a new learner earns gems for the first lesson", async ({ page }) => {
    await signUpFreshLearner(page);
    await finishFirstLesson(page);
    // The lesson's own line: a first perfect lesson also unlocks an achievement that pays 5 gems.
    await expect(page.getByRole("listitem").filter({ hasText: "Lesson complete" }).getByText("+5 gems")).toBeVisible();
    await page.getByRole("link", { name: "Continue" }).click();
    await page.waitForURL("**/learn");
    // The first lesson pays at least its 5 lesson gems.
    const label = await page.getByRole("link", { name: /gems, open the shop/ }).getAttribute("aria-label");
    expect(Number(/^([\d,]+) gems/.exec(label ?? "")?.[1].replaceAll(",", ""))).toBeGreaterThanOrEqual(5);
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
    const [{ streakFreezes }] = await query<{ streakFreezes: number }>(
      `select "streakFreezes" from "User" where email = $1`,
      [email],
    );
    expect(streakFreezes).toBe(0); // the freeze was used

    await page.goto("/profile");
    await expect(page.getByTitle(`${await localDay(email, 1)}: streak freeze`)).toBeVisible();
  });

  test("a learner claims a finished quest", async ({ page }) => {
    await signUpFreshLearner(page);
    await finishFirstLesson(page); // completes every easy quest
    await page.getByRole("link", { name: "Continue" }).click();
    await page.waitForURL("**/learn");
    const balance = async () =>
      Number(
        /^([\d,]+) gems/
          .exec((await page.getByRole("link", { name: /gems, open the shop/ }).getAttribute("aria-label")) ?? "")?.[1]
          .replaceAll(",", ""),
      );
    const before = await balance();

    const easy = page
      .locator("#quests")
      .getByRole("listitem")
      .filter({ has: page.getByText("5 gems", { exact: true }) });
    await easy.getByRole("button", { name: "Claim" }).click();
    await expect(easy.getByText("Claimed", { exact: true })).toBeVisible();
    await expect(easy.getByRole("status")).toHaveText("+5 gems claimed."); // announced, and focus kept on the row
    await expect(easy.getByRole("status")).toBeFocused();
    await expect.poll(balance).toBe(before + 5);
  });

  test("a learner buys a heart refill and two freezes", async ({ page }) => {
    const email = await signUpFreshLearner(page);
    await grantGems(email, 300);
    await query(`update "User" set hearts = 3, "heartsUpdatedAt" = now() where email = $1`, [email]);
    await page.goto("/shop");

    const refill = page.locator("section").filter({ has: page.getByRole("heading", { name: "Heart refill" }) });
    await refill.getByRole("button", { name: "Buy for 30 gems" }).click();
    await expect(refill.getByRole("button", { name: /Buy for/ })).toBeDisabled();
    await expect(refill.getByText("Your hearts are full")).toBeVisible();
    const [{ hearts }] = await query<{ hearts: number }>(`select hearts from "User" where email = $1`, [email]);
    expect(hearts).toBe(5);

    const freeze = page.locator("section").filter({ has: page.getByRole("heading", { name: "Streak freeze" }) });
    await freeze.getByRole("button", { name: "Buy for 75 gems" }).click();
    await expect(freeze.getByText("You have 1 of 2")).toBeVisible();
    await freeze.getByRole("button", { name: "Buy for 75 gems" }).click();
    await expect(freeze.getByText("You have 2 of 2")).toBeVisible();
    await expect(freeze.getByRole("button", { name: /Buy for/ })).toBeDisabled();
    await expect(freeze.getByText("You're holding the most you can")).toBeVisible();
  });

  test("an ended streak says how many freezes the learner had, not how many they hold now", async ({ page }) => {
    const email = await signUpFreshLearner(page);
    await grantGems(email, 100);
    // Streak 5, last lesson 4 days ago, no freezes: three missed days end it.
    await query(`update "User" set "currentStreak" = 5, "longestStreak" = 5, "lastStreakDay" = $2 where email = $1`, [
      email,
      await localDay(email, 4),
    ]);
    await page.goto("/learn");
    const notice = page.getByRole("status").filter({ hasText: "Your 5-day streak ended." });
    await expect(notice).toContainText("A streak freeze from the shop protects a missed day.");

    // Buying a freeze after the break must not rewrite history into "had 1 freeze".
    await page.goto("/shop");
    await page.getByRole("button", { name: "Buy for 75 gems" }).first().click();
    await expect(page.getByText("Streak freeze added.")).toBeVisible();
    await page.goto("/learn");
    await expect(notice).toContainText("A streak freeze from the shop protects a missed day.");
    await expect(notice).not.toContainText("had 1 freeze");
  });

  test("an ended streak keeps the freezes the learner held", async ({ page }) => {
    const email = await signUpFreshLearner(page);
    await query(
      `update "User" set "currentStreak" = 5, "longestStreak" = 5, "lastStreakDay" = $2, "streakFreezes" = 2 where email = $1`,
      [email, await localDay(email, 5)],
    );
    await page.goto("/learn");
    await expect(page.getByRole("status").filter({ hasText: "Your 5-day streak ended." })).toContainText(
      "You missed 4 days and had 2 freezes. Freezes are only used when they can save the streak, so both are still yours.",
    );
  });
});
