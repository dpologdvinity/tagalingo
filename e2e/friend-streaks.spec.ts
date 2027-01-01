/**
 * Friend streaks and the monthly challenge, end to end: two fresh learners follow each other, one invites the
 * other from their profile, the invite is accepted on the friends screen, and the shared count reaches 1 once
 * both have finished a lesson (each with a 10 XP goal, so one lesson reaches it). Every learner is new and
 * every handle random, so the test depends on neither earlier runs nor the seeded demo.
 */
import { expect, test, type Page } from "@playwright/test";
import { finishFirstLesson, logInAs, query, setUsername, signOut, signUpFreshLearner, uniqueUsername } from "./helpers";

/** A fresh learner with a known handle and a 10 XP daily goal, signed out again afterwards. */
async function newLearner(page: Page, prefix: string) {
  const email = await signUpFreshLearner(page);
  const username = uniqueUsername(prefix);
  await setUsername(email, username);
  await query(`update "User" set "dailyGoalXp" = 10 where email = $1`, [email]);
  await signOut(page);
  return { email, username };
}

/** Follow `username` from their profile as the signed-in learner. */
async function follow(page: Page, username: string) {
  await page.goto(`/u/${username}`);
  await page.getByRole("button", { name: "Follow E2E Learner" }).click();
  await expect(page.getByRole("button", { name: "Unfollow E2E Learner" })).toBeVisible();
}

test.describe("friend streaks", () => {
  test("two friends start a friend streak and both finish a lesson", async ({ page }) => {
    test.slow(); // four sign-ins and two lessons
    const a = await newLearner(page, "fsa");
    const b = await newLearner(page, "fsb");

    await logInAs(page, a.email);
    await follow(page, b.username);
    // Not mutual yet, so B's profile offers no friend streak.
    await expect(page.getByRole("button", { name: /Start a friend streak/ })).toHaveCount(0);
    await signOut(page);

    await logInAs(page, b.email);
    await follow(page, a.username);
    await page.getByRole("button", { name: "Start a friend streak with E2E Learner" }).click();
    await expect(page.getByText("Friend streak invite sent.")).toBeVisible();
    await signOut(page);

    await logInAs(page, a.email);
    await page.goto("/friends");
    const invites = page.getByRole("list", { name: "Friend streak invites for you" });
    await invites.getByRole("button", { name: "Accept the friend streak invite from E2E Learner" }).click();
    const streaks = page.getByRole("list", { name: "Your friend streaks" });
    await expect(streaks.getByRole("listitem")).toHaveCount(1);
    await expect(streaks.getByRole("listitem")).toContainText("0 days");

    await page.goto("/learn");
    // The month's challenge is on the path page, with its progress bar and days left.
    await expect(page.getByRole("heading", { name: /challenge$/ })).toBeVisible();
    await expect(page.getByText(/\d+ days? left/)).toBeVisible();
    await finishFirstLesson(page);
    await page.goto("/friends");
    await expect(streaks.getByRole("listitem")).toContainText("You’ve reached today’s goal. Waiting for E2E.");
    await expect(streaks.getByRole("listitem")).toContainText("0 days");
    await signOut(page);

    await logInAs(page, b.email);
    await finishFirstLesson(page);
    await page.goto("/friends");
    await expect(streaks.getByRole("listitem")).toContainText("1 day");
    // Both profiles show it, with the friend's name and the count.
    await page.goto(`/u/${b.username}`);
    const onProfile = page.getByRole("list", { name: "E2E Learner’s friend streaks" });
    await expect(onProfile.getByRole("listitem")).toContainText("1 day");
    await expect(onProfile.getByRole("link", { name: "E2E Learner" })).toHaveAttribute("href", `/u/${a.username}`);
    await page.goto(`/u/${a.username}`);
    await expect(page.getByRole("link", { name: "You have a friend streak together" })).toBeVisible();
    await expect(onProfile.getByRole("listitem")).toContainText("1 day");

    // Unfollowing ends it.
    await page.getByRole("button", { name: "Unfollow E2E Learner" }).click();
    await expect(page.getByRole("button", { name: "Follow E2E Learner" })).toBeVisible();
    await page.goto("/friends");
    await expect(page.getByText("No friend streaks yet.")).toBeVisible();
  });
});
