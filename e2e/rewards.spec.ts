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

  test("a learner claims a finished quest", async ({ page }) => {
    await signUpFreshLearner(page);
    await finishFirstLesson(page); // completes every easy quest
    await page.getByRole("link", { name: "Continue" }).click();
    await page.waitForURL("**/learn");
    const balance = async () =>
      Number(
        /^(\d+) gems/.exec(
          (await page.getByRole("link", { name: /gems, open the shop/ }).getAttribute("aria-label")) ?? "",
        )?.[1],
      );
    const before = await balance();

    const easy = page.locator("#quests").getByRole("listitem").first();
    await easy.getByRole("button", { name: "Claim" }).click();
    await expect(easy.getByText("Claimed", { exact: true })).toBeVisible();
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
});
