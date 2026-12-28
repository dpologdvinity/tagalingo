/**
 * Friends: two fresh learners find each other by search, follow, and see each other on the Friends league,
 * the following list and the follower count; the private toggle hides a profile's stats. Every learner is
 * new and every handle random, so the tests depend on neither the clock nor earlier runs.
 */
import { expect, test, type Page } from "@playwright/test";
import { logInAs, logInAsDemo, query, setUsername, signOut, signUpFreshLearner, uniqueUsername } from "./helpers";

/** A fresh learner with a known handle, signed out again afterwards. */
async function newLearner(page: Page, prefix: string) {
  const email = await signUpFreshLearner(page);
  const username = uniqueUsername(prefix);
  await setUsername(email, username);
  await signOut(page);
  return { email, username };
}

test.describe("friends", () => {
  test("a new learner gets a username and a profile page", async ({ page }) => {
    const email = await signUpFreshLearner(page);
    const [{ username }] = await query<{ username: string }>(`select username from "User" where email = $1`, [email]);
    expect(username).toMatch(/^e2elearner\d{4}$/);
    await page.goto(`/u/${username}`);
    await expect(page.getByRole("heading", { level: 1, name: "E2E Learner" })).toBeVisible();
    await expect(page.getByText(`@${username}`)).toBeVisible();
  });

  test("A follows B from search, then B shows on A's Friends league and following list", async ({ page }) => {
    const b = await newLearner(page, "bee");
    const a = await newLearner(page, "ay");

    await logInAs(page, a.email);
    await page.goto("/friends");
    await page.getByLabel("Username or name").fill(b.username.slice(0, 7));
    await page.getByRole("button", { name: "Search" }).click();
    const result = page
      .getByRole("list", { name: "Search results" })
      .getByRole("listitem")
      .filter({ hasText: b.username });
    await expect(result).toBeVisible();
    await result.getByRole("button", { name: "Follow E2E Learner" }).click();
    await expect(result.getByRole("button", { name: "Unfollow E2E Learner" })).toBeVisible();

    await page.goto("/leaderboard?board=friends");
    const board = page.getByRole("list", { name: "Friends this week" });
    await expect(board.getByRole("listitem")).toHaveCount(2); // A and B, both at 0 XP
    await expect(board.getByRole("listitem").filter({ hasText: "(you)" })).toHaveAttribute("aria-current", "true");

    await page.goto(`/u/${a.username}/following`);
    await expect(page.getByRole("list", { name: "Following" }).getByText(`@${b.username}`)).toBeVisible();

    // Following someone unlocks "Friendly", paid straight away.
    await page.goto("/achievements");
    const friendly = page.getByRole("listitem").filter({ hasText: "Friendly" });
    await expect(friendly).toContainText("Tier 1 of 3");
    const unlocks = await query(
      `select 1 from "AchievementUnlock" au join "User" u on u.id = au."userId"
       where u.email = $1 and au."achievementKey" = 'friendly' and au.tier = 1`,
      [a.email],
    );
    expect(unlocks).toHaveLength(1);

    // B's page counts the new follower.
    await signOut(page);
    await logInAs(page, b.email);
    await page.goto(`/u/${b.username}`);
    await expect(page.getByRole("link", { name: /^1\s+Follower$/ })).toBeVisible();
    await page.getByRole("link", { name: /Follower/ }).click();
    await expect(page.getByRole("list", { name: "Followers" }).getByText(`@${a.username}`)).toBeVisible();
  });

  test("unfollowing removes the friend from the board", async ({ page }) => {
    const b = await newLearner(page, "cee");
    const a = await newLearner(page, "dee");
    await logInAs(page, a.email);
    await page.goto(`/u/${b.username}`);
    await page.getByRole("button", { name: "Follow E2E Learner" }).click();
    await expect(page.getByRole("button", { name: "Unfollow E2E Learner" })).toBeVisible();
    await page.getByRole("button", { name: "Unfollow E2E Learner" }).click();
    await expect(page.getByRole("button", { name: "Follow E2E Learner" })).toBeVisible();
    await page.goto("/leaderboard?board=friends");
    await expect(page.getByText("You aren’t following anyone yet.")).toBeVisible();
  });

  test("a private profile shows only a name and username, and drops out of search", async ({ page }) => {
    const b = await newLearner(page, "eff");
    const a = await newLearner(page, "gee");

    await logInAs(page, b.email);
    await page.goto("/profile");
    await page.getByLabel("Private profile").check();
    await page.getByRole("button", { name: "Save settings" }).click();
    await expect(page.getByText("Saved.")).toBeVisible();
    await signOut(page);

    await logInAs(page, a.email);
    await page.goto(`/u/${b.username}`);
    await expect(page.getByRole("heading", { level: 1, name: "E2E Learner" })).toBeVisible();
    await expect(page.getByText("This profile is private.")).toBeVisible();
    // The app header shows the viewer's own streak, so look only inside the page content.
    const content = page.getByRole("main");
    await expect(content.getByText("Day streak")).toHaveCount(0);
    await expect(content.getByText("Total XP")).toHaveCount(0);
    await expect(content.getByRole("button", { name: /Follow/ })).toHaveCount(0);

    await page.goto(`/friends?q=${b.username}`);
    await expect(page.getByText(/Nobody found/)).toBeVisible();
  });

  test("settings: a taken or reserved username is refused, a free one is saved", async ({ page }) => {
    const a = await newLearner(page, "hee");
    const b = await newLearner(page, "jay");
    await logInAs(page, a.email);
    await page.goto("/profile");
    const box = page.getByRole("textbox", { name: /^Username/ });
    await box.fill(b.username);
    await page.getByRole("button", { name: "Save settings" }).click();
    await expect(page.getByText("That username is taken. Try another.")).toBeVisible();
    await box.fill("Admin");
    await page.getByRole("button", { name: "Save settings" }).click();
    await expect(page.getByText("That username isn’t available. Try another.")).toBeVisible();
    const fresh = uniqueUsername("Kay");
    await box.fill(fresh);
    await page.getByRole("button", { name: "Save settings" }).click();
    await expect(page.getByText("Saved.")).toBeVisible();
    await page.goto(`/u/${fresh.toLowerCase()}`);
    await expect(page.getByText(`@${fresh.toLowerCase()}`)).toBeVisible();
  });

  test("the demo learner has friends, a feed and a follower", async ({ page }) => {
    await logInAsDemo(page);
    await page.goto("/friends");
    await expect(page.getByRole("list", { name: "Recent activity from people you follow" })).toBeVisible();
    await page.goto("/leaderboard?board=friends");
    await expect(page.getByRole("list", { name: "Friends this week" }).getByRole("listitem")).toHaveCount(5);
  });

  test("a profile can be reported once, and your own cannot", async ({ page }) => {
    const b = await newLearner(page, "ell");
    const a = await newLearner(page, "emm");
    await logInAs(page, a.email);
    await page.goto(`/u/${b.username}`);
    await page.getByText("Report profile").click();
    await page.getByRole("button", { name: "Send report" }).click();
    await expect(page.getByText("Thanks. We’ll take a look.")).toBeVisible();
    const rows = await query(
      `select 1 from "ProfileReport" r join "User" u on u.id = r."reportedId" where u.username = $1`,
      [b.username],
    );
    expect(rows).toHaveLength(1);
    await page.goto(`/u/${a.username}`);
    await expect(page.getByText("Report profile")).toHaveCount(0);
  });
});
