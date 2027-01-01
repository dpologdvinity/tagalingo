/**
 * Screenshots of the key screens for pull-request review, on desktop and mobile.
 *
 * Only runs when SCREENSHOTS_DIR is set (CI sets it); images are written to
 * `$SCREENSHOTS_DIR/<project>/<nn>-<screen>.png` and the "PR screenshots" job in ci.yml posts
 * them on the pull request. These are pictures, not assertions: a screen that fails to render
 * fails the spec that covers it elsewhere.
 */
import path from "node:path";
import { expect, test, type Page } from "@playwright/test";
import {
  answerCurrent,
  clearIpBuckets,
  emailedLink,
  finishUnit,
  logInAsDemo,
  playLegendary,
  playTest,
  query,
  seedLeagueWeek,
  signUpFreshLearner,
  userIdOf,
} from "./helpers";
import { stubPushApi } from "./push-stub";

const DIR = process.env.SCREENSHOTS_DIR;

test.describe("screenshots", () => {
  test.skip(!DIR, "set SCREENSHOTS_DIR to capture screenshots");

  async function shoot(page: Page, project: string, name: string) {
    // Not "networkidle": abandoned route prefetches can keep the network busy indefinitely.
    await page.waitForLoadState("load");
    // Let fonts and entrance animations finish so the shot shows the settled screen. Infinite
    // animations (pulsing badges) never finish, so only finite ones are awaited.
    await page.evaluate(async () => {
      await document.fonts.ready;
      const finite = document.getAnimations().filter((a) => a.effect?.getComputedTiming().iterations !== Infinity);
      await Promise.all(finite.map((a) => a.finished.catch(() => undefined)));
    });
    await page.screenshot({ path: path.join(DIR!, project, `${name}.png`) });
  }

  test("key screens", async ({ page }, testInfo) => {
    const project = testInfo.project.name;

    await page.goto("/");
    await shoot(page, project, "01-landing");

    await page.goto("/privacy");
    await shoot(page, project, "14-privacy");

    await logInAsDemo(page);
    await shoot(page, project, "02-learn");
    await page.getByRole("heading", { name: /challenge$/ }).scrollIntoViewIfNeeded();
    await shoot(page, project, "02-monthly-challenge");
    await page.goto("/skills/pagbati");
    await shoot(page, project, "03-skill");
    await page.goto("/leaderboard");
    await shoot(page, project, "04-leaderboard");
    await page.goto("/leaderboard?board=friends");
    await shoot(page, project, "04-friends-league");
    await page.goto("/friends");
    await shoot(page, project, "04-friends");
    await page.goto("/u/demo_learner");
    await shoot(page, project, "04-public-profile");
    // The rival the demo shares a friend streak with: its friend streaks and monthly badges (seeded).
    const [partner] = await query<{ username: string }>(
      `select u.username from "FriendStreak" s join "User" u on u.id in (s."userAId", s."userBId")
       join "User" d on d.id in (s."userAId", s."userBId")
       where d.email = 'demo@tagalingo.app' and u.id <> d.id and s.status = 'ACTIVE' limit 1`,
    );
    await page.goto(`/u/${partner.username}`);
    await page.getByRole("heading", { name: "Friend streaks" }).scrollIntoViewIfNeeded();
    await shoot(page, project, "04-friend-streaks-and-badges");
    await page.goto("/profile");
    await shoot(page, project, "05-profile");
    await page.goto("/shop");
    await shoot(page, project, "05-shop");
    await page.goto("/achievements");
    await shoot(page, project, "05-achievements");
    await page.goto("/practice/challenge");
    await shoot(page, project, "05-speed-round-intro");
    await page.getByRole("button", { name: "Start" }).click();
    await expect(page.locator("button[lang=tl]").first()).toBeVisible();
    await shoot(page, project, "05-speed-round-board");
    const [skill] = await query<{ id: string }>(`select id from "Skill" where slug = 'pagbati'`);
    await page.goto(`/studio/skills/${skill.id}`);
    await shoot(page, project, "06-studio");
    await page.goto("/studio/verbs");
    await shoot(page, project, "09-studio-verbs");
    await page.goto("/grammar");
    await shoot(page, project, "10-grammar");
    await page.goto("/words");
    await shoot(page, project, "10b-words");
    await page.goto("/chat?scene=market");
    await shoot(page, project, "11-market-role-play");
    await page.goto("/chat?scene=market-listening");
    await shoot(page, project, "12-market-listening");
    await page.goto("/chat?scene=bus-stop-listening");
    await shoot(page, project, "13-bus-stop-listening");

    // A lesson as a fresh learner: the first exercise, then the feedback for a wrong answer.
    await page.context().clearCookies();
    await signUpFreshLearner(page);
    await page.getByRole("button", { name: /Pagbati/ }).click();
    await page.getByRole("link", { name: "Start lesson" }).click();
    await page.waitForURL("**/lesson/**");
    await expect(page.locator("[data-exercise-id]")).toBeVisible();
    await shoot(page, project, "07-lesson");
    await answerCurrent(page, { wrong: true });
    await expect(page.getByRole("button", { name: "Continue" })).toBeVisible();
    await shoot(page, project, "08-feedback");
  });

  test("onboarding, placement, checkpoint and jump ahead", async ({ page }, testInfo) => {
    test.slow();
    const project = testInfo.project.name;
    await signUpFreshLearner(page, { onboard: true });
    await shoot(page, project, "15-onboarding-reason");
    await page.getByRole("radio", { name: "Travel" }).check();
    await page.getByRole("button", { name: "Continue" }).click();
    await shoot(page, project, "15-onboarding-goal");
    await page.getByRole("button", { name: "Continue" }).click();
    await page.getByRole("radio", { name: /Find my level/ }).check();
    await shoot(page, project, "15-onboarding-level");
    await page.getByRole("button", { name: "Let’s go" }).click();
    await page.waitForURL("**/placement");
    await shoot(page, project, "16-placement-intro");
    await page.getByRole("button", { name: "Start the test" }).click();
    await expect(page.locator("[data-exercise-id]")).toBeVisible();
    await shoot(page, project, "16-placement-question");
    await playTest(page);
    await expect(page.getByRole("heading", { name: /You placed into Unit/ })).toBeVisible();
    await shoot(page, project, "16-placement-result");

    // A learner with Unit 1 done: the checkpoint card, its result, and a locked unit's "Jump here?".
    await page.context().clearCookies();
    const email = await signUpFreshLearner(page);
    await finishUnit(email, 1);
    await page.goto("/learn");
    await expect(page.getByRole("region", { name: "Unit 1 checkpoint" })).toBeVisible();
    await shoot(page, project, "17-checkpoint-card");
    await page.getByRole("link", { name: "Start the checkpoint" }).click();
    await shoot(page, project, "17-checkpoint-intro");
    await page.getByRole("button", { name: "Start the checkpoint" }).click();
    await playTest(page);
    await expect(page.getByRole("heading", { name: "Unit crowned!" })).toBeVisible();
    await shoot(page, project, "17-checkpoint-crowned");
    await page.getByRole("link", { name: "Back to the path" }).click();
    await page.getByRole("link", { name: "Jump here?" }).first().click();
    await shoot(page, project, "18-test-out-intro");
  });

  test("Legendary: the card, a run, the pass and fail screens and the gold path", async ({ page }, testInfo) => {
    test.slow();
    const project = testInfo.project.name;
    const email = await signUpFreshLearner(page);
    await finishUnit(email, 1);
    await page.goto("/learn");
    const card = page.getByRole("region", { name: "Unit 1 Legendary" });
    await card.scrollIntoViewIfNeeded();
    await shoot(page, project, "22-legendary-card");
    await card.getByRole("link", { name: "Start Legendary" }).click();
    await expect(page.locator("[data-exercise-id]")).toBeVisible();
    await shoot(page, project, "22-legendary-question");
    let shot = false;
    await playLegendary(page, 4, async () => {
      if (shot) return;
      shot = true;
      await shoot(page, project, "22-legendary-feedback");
    });
    await expect(page.getByRole("heading", { name: "So close!" })).toBeVisible();
    await shoot(page, project, "22-legendary-failed");
    await page.getByRole("button", { name: "Try again" }).click();
    await playLegendary(page, 0);
    await expect(page.getByRole("heading", { name: "Legendary!" })).toBeVisible();
    await shoot(page, project, "22-legendary-passed");
    await page.goto("/learn");
    await page
      .getByRole("button", { name: /: Legendary$/ })
      .first()
      .scrollIntoViewIfNeeded();
    await shoot(page, project, "22-legendary-path");
  });

  test("daily reminder settings", async ({ page }, testInfo) => {
    // The push API is stubbed (headless Chromium has none), so the card shows the switch on, as a learner sees it.
    await stubPushApi(page, { permission: "granted" });
    await signUpFreshLearner(page);
    await page.goto("/profile");
    await page.getByRole("switch", { name: "Daily reminder" }).click();
    await expect(page.getByText("Reminders are on.")).toBeVisible();
    await page.getByRole("heading", { name: "Reminders" }).scrollIntoViewIfNeeded();
    await shoot(page, testInfo.project.name, "19-reminders");
  });

  test("account email: verify banner, email card, forgot and reset password, confirm email", async ({
    page,
  }, testInfo) => {
    const project = testInfo.project.name;
    const email = await signUpFreshLearner(page);
    await expect(page.getByRole("region", { name: "Confirm your email" })).toBeVisible();
    await shoot(page, project, "20-verify-banner");
    await page.goto("/profile");
    await page.getByRole("heading", { name: "Email" }).scrollIntoViewIfNeeded();
    await page.getByText("Change email").click();
    await shoot(page, project, "20-email-card");
    const verify = await emailedLink(email, "/verify-email");

    await page.context().clearCookies();
    await clearIpBuckets();
    await page.goto("/forgot-password");
    await shoot(page, project, "21-forgot-password");
    await page.getByLabel("Email").fill(email);
    await page.getByRole("button", { name: "Send me a link" }).click();
    await expect(page.getByRole("status")).toBeVisible();
    await shoot(page, project, "21-forgot-password-sent");
    await page.goto(await emailedLink(email, "/reset-password"));
    await shoot(page, project, "22-reset-password");
    await page.goto(verify);
    await shoot(page, project, "23-verify-email");
  });

  test("league result card", async ({ page }, testInfo) => {
    const email = await signUpFreshLearner(page);
    await seedLeagueWeek({ userId: await userIdOf(email), weeksAgo: 2, tier: 0, xp: 60, rivalXps: [20] });
    await page.goto("/learn");
    await expect(page.getByTestId("league-result")).toBeVisible();
    await shoot(page, testInfo.project.name, "04-league-result");
  });

  // One dark-mode shot per key screen. The demo learner is shared, so its theme goes back to "system" afterwards.
  test("dark theme", async ({ page }, testInfo) => {
    const project = testInfo.project.name;
    const demo = "demo@tagalingo.app";
    await query(`update "User" set theme = 'dark' where email = $1`, [demo]);
    try {
      await logInAsDemo(page);
      for (const [name, path] of [
        ["30-dark-learn", "/learn"],
        ["31-dark-skill", "/skills/pagbati"],
        ["32-dark-leaderboard", "/leaderboard"],
        ["33-dark-profile", "/profile"],
        ["34-dark-shop", "/shop"],
        ["35-dark-achievements", "/achievements"],
        ["36-dark-chat", "/chat"],
      ] as const) {
        await page.goto(path);
        await shoot(page, project, name);
      }
    } finally {
      await query(`update "User" set theme = 'system' where email = $1`, [demo]);
    }

    // The lesson player and its feedback panel, as a fresh learner who chose dark.
    await page.context().clearCookies();
    const email = await signUpFreshLearner(page);
    await query(`update "User" set theme = 'dark' where email = $1`, [email]);
    await page.reload();
    await page.getByRole("button", { name: /Pagbati/ }).click();
    await page.getByRole("link", { name: "Start lesson" }).click();
    await page.waitForURL("**/lesson/**");
    await expect(page.locator("[data-exercise-id]")).toBeVisible();
    await shoot(page, project, "37-dark-lesson");
    await answerCurrent(page, { wrong: true });
    await expect(page.getByRole("button", { name: "Continue" })).toBeVisible();
    await shoot(page, project, "38-dark-feedback");

    await page.goto("/offline");
    await shoot(page, project, "39-dark-offline");
  });
});
