/**
 * Accessibility: every screen passes axe-core's WCAG 2.2 A/AA rules on desktop and mobile.
 *
 * Every scan runs in both colour themes: signed-out pages follow the emulated device setting, signed-in pages use the
 * learner's saved theme. Pages are scanned after they settle, signed out, as the demo reviewer, and mid-lesson
 * (an exercise, its feedback panel and the "Explain" panel), on a grammar card and mid-story (a line with its gloss
 * and translation open, a question, its feedback, the speaker match and the results), as a fresh learner. A failure lists each violated rule
 * with the offending elements; the full axe results are attached to the test report.
 */
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page, type TestInfo } from "@playwright/test";
import { createGrammarFixture, FIXTURE, removeGrammarFixture } from "./grammar-fixture";
import {
  answerCurrent,
  answerStoryQuestion,
  clearIpBuckets,
  dismissGrammarCard,
  emailedLink,
  finishFirstLesson,
  finishSkill,
  finishUnit,
  logInAsDemo,
  playTest,
  query,
  signUpFreshLearner,
  storyPayload,
  unlockStories,
} from "./helpers";
import { stubPushApi } from "./push-stub";

const THEMES = ["light", "dark"] as const;
type ThemeName = (typeof THEMES)[number];

/** Save a theme for the learner with this email, bypassing the settings form (which has its own test). */
async function setTheme(email: string, theme: ThemeName | "system") {
  await query(`update "User" set theme = $1 where email = $2`, [theme, email]);
}

/** Sign up a fresh learner who has chosen `theme`; the reload makes the server render it. */
async function signUpWithTheme(page: Page, theme: ThemeName): Promise<string> {
  const email = await signUpFreshLearner(page);
  await setTheme(email, theme);
  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
  return email;
}

const DEMO_EMAIL = "demo@tagalingo.app";
const WCAG_TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];

async function expectAccessible(page: Page, testInfo: TestInfo, label: string) {
  const results = await new AxeBuilder({ page }).withTags(WCAG_TAGS).analyze();
  await testInfo.attach(`axe-${label}.json`, {
    body: JSON.stringify(results, null, 2),
    contentType: "application/json",
  });
  const summary = results.violations.map((v) => {
    const nodes = v.nodes.map((n) => {
      // color-contrast reports the measured colours, which is what a fix needs.
      const data = n.any[0]?.data as { fgColor?: string; bgColor?: string; contrastRatio?: number } | undefined;
      const colours = data?.contrastRatio ? ` (${data.fgColor} on ${data.bgColor}: ${data.contrastRatio}:1)` : "";
      return `${n.target.join(" ")}${colours}`;
    });
    return `${v.id} (${v.impact}): ${v.help}\n    ${nodes.join("\n    ")}`;
  });
  // Soft, so one run reports every page instead of stopping at the first.
  expect.soft(summary, `${label} has accessibility violations`).toEqual([]);
}

test.describe("accessibility", () => {
  for (const theme of THEMES) {
    test(`public pages (${theme})`, async ({ page }, testInfo) => {
      await page.emulateMedia({ colorScheme: theme });
      for (const path of ["/", "/login", "/signup", "/forgot-password", "/privacy", "/terms", "/offline"] as const) {
        await page.goto(path);
        await page.waitForLoadState("networkidle");
        await expectAccessible(page, testInfo, `${path} (${theme})`);
      }
    });
  }

  for (const theme of THEMES)
    test(`account email screens and the verify banner (${theme})`, async ({ page }, testInfo) => {
      const email = await signUpWithTheme(page, theme);
      await expect(page.getByRole("region", { name: "Confirm your email" })).toBeVisible();
      await expectAccessible(page, testInfo, `/learn with the verify banner (${theme})`);
      const verify = await emailedLink(email, "/verify-email");

      await page.context().clearCookies();
      await page.emulateMedia({ colorScheme: theme });
      await clearIpBuckets();
      await page.goto("/forgot-password");
      await page.getByLabel("Email").fill(email);
      await page.getByRole("button", { name: "Send me a link" }).click();
      await expect(page.getByRole("status")).toBeVisible();
      await expectAccessible(page, testInfo, `/forgot-password, sent (${theme})`);

      await page.goto(await emailedLink(email, "/reset-password"));
      await expect(page.getByLabel("New password")).toBeVisible();
      await expectAccessible(page, testInfo, `/reset-password (${theme})`);
      await page.goto(verify);
      await expect(page.getByRole("button", { name: "Confirm my email" })).toBeVisible();
      await expectAccessible(page, testInfo, `/verify-email (${theme})`);
      await page.getByRole("button", { name: "Confirm my email" }).click();
      await expect(page.getByRole("status")).toBeVisible();
      await expectAccessible(page, testInfo, `/verify-email, confirmed (${theme})`);
      await page.goto("/reset-password?token=expired");
      await expectAccessible(page, testInfo, `/reset-password, expired link (${theme})`);
    });

  for (const theme of THEMES)
    test(`signed-in pages (${theme})`, async ({ page }, testInfo) => {
      test.slow(); // a dozen or more pages, each loaded and scanned
      // The demo account is shared, so put its theme back whatever happens.
      await setTheme(DEMO_EMAIL, theme);
      try {
        await signedInPages(page, testInfo, theme);
      } finally {
        await setTheme(DEMO_EMAIL, "system");
      }
    });

  async function signedInPages(page: Page, testInfo: TestInfo, theme: ThemeName) {
    await logInAsDemo(page);
    await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
    const [skill] = await query<{ id: string }>(`select id from "Skill" where slug = 'pagbati'`);
    // A rival the demo follows, so the profile, its follower list and a search result have real people in them.
    const [friend] = await query<{ username: string }>(
      `select u.username from "Follow" f join "User" u on u.id = f."followeeId" join "User" d on d.id = f."followerId"
       where d.email = 'demo@tagalingo.app' order by f."createdAt" desc limit 1`,
    );
    const [partner] = await query<{ username: string }>(
      `select u.username from "FriendStreak" s join "User" u on u.id in (s."userAId", s."userBId")
       join "User" d on d.id in (s."userAId", s."userBId")
       where d.email = 'demo@tagalingo.app' and u.id <> d.id and s.status = 'ACTIVE' limit 1`,
    );
    const paths = [
      "/learn",
      // The 404 as signed-in learners see it: unknown URL (root) and unknown skill (inside the app frame).
      "/no-such-page",
      "/skills/no-such-skill",
      "/skills/pagbati",
      "/leaderboard",
      "/leaderboard?board=all",
      "/leaderboard?board=friends",
      "/friends",
      "/friends?q=li",
      `/u/${friend.username}`,
      `/u/${friend.username}/followers`,
      // The rival the demo shares a friend streak with (seeded): its friend streaks and monthly badges.
      `/u/${partner.username}`,
      "/u/demo_learner",
      "/u/demo_learner/following",
      "/profile",
      "/shop",
      "/achievements",
      "/chat",
      "/chat?scene=market",
      "/chat?scene=market-listening",
      "/chat?scene=bus-stop-listening",
      "/guide",
      "/grammar",
      "/words",
      "/practice/challenge",
      "/stories",
      "/studio",
      "/studio/grammar",
      "/studio/verbs",
      `/studio/skills/${skill.id}`,
      // The demo learner has finished lessons to practise, so no grammar card comes first.
      `/practice?skill=${skill.id}`,
    ];
    for (const path of paths) {
      await page.goto(path);
      await page.waitForLoadState("networkidle");
      await expectAccessible(page, testInfo, `${path} (${theme})`);
    }
  }

  for (const theme of THEMES)
    test(`ending a friend streak asks first (${theme})`, async ({ page }, testInfo) => {
      // The demo's seeded friend streak; "Keep it" leaves it as it was, so the shared account is unchanged.
      await setTheme(DEMO_EMAIL, theme);
      try {
        await logInAsDemo(page);
        await page.goto("/friends");
        const streaks = page.getByRole("list", { name: "Your friend streaks" });
        await streaks.getByRole("button", { name: /^End the friend streak with/ }).click();
        await expect(streaks.getByRole("button", { name: "Yes, end it" })).toBeVisible();
        // Focus moves into the question (the End button it replaced is gone) and back to End afterwards.
        await expect(streaks.getByRole("button", { name: "Keep it" })).toBeFocused();
        await expectAccessible(page, testInfo, `/friends ending a friend streak (${theme})`);
        await streaks.getByRole("button", { name: "Keep it" }).click();
        await expect(streaks.getByRole("button", { name: /^End the friend streak with/ })).toBeFocused();
      } finally {
        await setTheme(DEMO_EMAIL, "system");
      }
    });

  for (const theme of THEMES)
    test(`the results screen with an achievement unlocked (${theme})`, async ({ page }, testInfo) => {
      test.slow();
      await signUpWithTheme(page, theme);
      await finishFirstLesson(page);
      await expect(page.getByRole("heading", { name: /Achievements? unlocked!/ })).toBeVisible();
      await expect(page.getByRole("heading", { name: "Lesson complete!" })).toBeFocused();
      await expectAccessible(page, testInfo, `results-with-unlock (${theme})`);
    });

  for (const theme of THEMES)
    test(`the speed round board and its results (${theme})`, async ({ page }, testInfo) => {
      test.setTimeout(150_000);
      const email = await signUpWithTheme(page, theme);
      await finishSkill(email, "pagbati");
      await page.goto("/practice/challenge");
      await page.getByRole("button", { name: "Start" }).click();
      await expect(page.locator("button[lang=tl]").first()).toBeVisible();
      await expectAccessible(page, testInfo, `speed-round-board (${theme})`);
      await expect(page.getByRole("heading", { name: "Time’s up!" })).toBeVisible({ timeout: 90_000 });
      await expectAccessible(page, testInfo, `speed-round-results (${theme})`);
    });

  // The demo learner can't delete their account, so the form is scanned as a fresh learner, open.
  for (const theme of THEMES)
    test(`the profile with the delete-account form open (${theme})`, async ({ page }, testInfo) => {
      await signUpWithTheme(page, theme);
      await page.goto("/profile");
      await page.getByText("Delete account", { exact: true }).click();
      await expect(page.getByLabel(/Type DELETE/)).toBeVisible();
      await expectAccessible(page, testInfo, `/profile delete form (${theme})`);
    });

  // Headless Chromium has no notifications, so the reminder switch is scanned with the push API stubbed: switched on,
  // with a changed time showing the "Save time" button.
  for (const theme of THEMES)
    test(`the profile with daily reminders on (${theme})`, async ({ page }, testInfo) => {
      await stubPushApi(page, { permission: "granted" });
      await signUpWithTheme(page, theme);
      await page.goto("/profile");
      await page.getByRole("switch", { name: "Daily reminder" }).click();
      await expect(page.getByText("Reminders are on.")).toBeVisible();
      await page.getByLabel("Reminder time").fill("07:30");
      await expect(page.getByRole("button", { name: "Save time" })).toBeVisible();
      await expectAccessible(page, testInfo, `/profile reminders (${theme})`);
    });

  // The explanation that replaces the switch (here: notifications blocked) is scanned too.
  for (const theme of THEMES)
    test(`the profile with reminders blocked by the browser (${theme})`, async ({ page }, testInfo) => {
      await stubPushApi(page, { permission: "denied" });
      await signUpWithTheme(page, theme);
      await page.goto("/profile");
      await expect(page.getByText("Notifications are blocked for Tagalingo.")).toBeVisible();
      await expectAccessible(page, testInfo, `/profile reminders blocked (${theme})`);
    });

  test("spaced review caught-up screen", async ({ page }, testInfo) => {
    await logInAsDemo(page);
    await page.goto("/practice?review=due");
    await expect(page.getByRole("heading", { name: "You’re caught up on spaced review" })).toBeVisible();
    await expectAccessible(page, testInfo, "spaced-review-caught-up");
  });

  for (const theme of THEMES)
    test(`a lesson: exercise and feedback (${theme})`, async ({ page }, testInfo) => {
      await signUpWithTheme(page, theme);
      await page.getByRole("button", { name: /Pagbati/ }).click();
      await page.getByRole("link", { name: "Start lesson" }).click();
      await page.waitForURL("**/lesson/**");
      await expect(page.locator("[data-exercise-id]")).toBeVisible();
      await expectAccessible(page, testInfo, `lesson-exercise (${theme})`);

      await answerCurrent(page, { wrong: true });
      await expect(page.getByRole("button", { name: "Continue" })).toBeVisible();
      await expectAccessible(page, testInfo, `lesson-feedback (${theme})`);

      // "Explain my answer" opens inside the feedback sheet.
      await page.getByRole("button", { name: "Explain" }).click();
      const explanation = page.getByRole("region", { name: "Explanation" });
      await expect(explanation).toBeVisible();
      await expect(explanation.getByText("Explaining…")).toHaveCount(0);
      await expectAccessible(page, testInfo, `lesson-explanation (${theme})`);
    });

  for (const theme of THEMES)
    test(`a story: lines, questions, feedback and results (${theme})`, async ({ page }, testInfo) => {
      test.slow(); // a whole story, scanned five times
      const slug = "sa-bahay-ni-lola";
      const email = await signUpWithTheme(page, theme);
      await unlockStories(email, "unang-hakbang");
      const payload = await storyPayload(slug);
      await page.goto(`/stories/${slug}`);
      const first = page.getByRole("listitem").first();
      await first.getByRole("button", { name: "bahay", exact: true }).click();
      await first.getByRole("button", { name: "Show translation" }).click();
      await expectAccessible(page, testInfo, `story-line (${theme})`);

      const question = page.locator("[data-story-step]");
      const next = page.getByRole("button", { name: /^(Continue|Finish)$/ });
      while (!(await question.isVisible())) await next.click();
      await expectAccessible(page, testInfo, `story-question (${theme})`);
      await answerStoryQuestion(page, payload, { wrong: true });
      await expectAccessible(page, testInfo, `story-feedback (${theme})`);
      await answerStoryQuestion(page, payload);

      // On to the closing speaker match, answering what comes up on the way.
      for (;;) {
        await expect(question.or(next.and(page.locator(":enabled")))).toBeVisible();
        if (await question.isVisible()) {
          const step = Number(await question.getAttribute("data-story-step"));
          if (payload.steps[step].type === "match_speakers") break;
          await answerStoryQuestion(page, payload);
        }
        await next.click();
      }
      await answerStoryQuestion(page, payload, { wrong: true });
      await expectAccessible(page, testInfo, `story-match (${theme})`);
      await answerStoryQuestion(page, payload);
      await next.click();
      // Completion settles streak, quests and achievements in one transaction: slower than a check on a busy machine.
      await expect(page.getByRole("heading", { name: "Story complete!" })).toBeVisible({ timeout: 20_000 });
      await expectAccessible(page, testInfo, `story-results (${theme})`);
    });

  test("onboarding, the placement test and its results", async ({ page }, testInfo) => {
    test.slow();
    await signUpFreshLearner(page, { onboard: true });
    await expect(page.getByRole("heading", { name: "Why are you learning Tagalog?" })).toBeVisible();
    await expectAccessible(page, testInfo, "onboarding-reason");
    await page.getByRole("radio", { name: "Work" }).check();
    await expectAccessible(page, testInfo, "onboarding-reason-chosen");
    await page.getByRole("button", { name: "Continue" }).click();
    await expectAccessible(page, testInfo, "onboarding-goal");
    await page.getByRole("button", { name: "Continue" }).click();
    await page.getByRole("radio", { name: /Find my level/ }).check();
    await expectAccessible(page, testInfo, "onboarding-level");
    await page.getByRole("button", { name: "Let’s go" }).click();
    await page.waitForURL("**/placement");
    await expectAccessible(page, testInfo, "placement-intro");
    await page.getByRole("button", { name: "Start the test" }).click();
    await expect(page.locator("[data-exercise-id]")).toBeVisible();
    await expectAccessible(page, testInfo, "placement-question");
    await playTest(page);
    await expect(page.getByRole("heading", { name: /You placed into Unit/ })).toBeVisible();
    await expectAccessible(page, testInfo, "placement-results");
  });

  test("the path with a checkpoint to take, and the checkpoint and test-out screens", async ({ page }, testInfo) => {
    test.slow();
    const email = await signUpFreshLearner(page);
    // Unit 1 not finished: a locked checkpoint and "Jump here?" on the locked units.
    await expectAccessible(page, testInfo, "learn-checkpoint-locked");
    await finishUnit(email, 1);
    await page.goto("/learn");
    await expect(page.getByRole("region", { name: "Unit 1 checkpoint" })).toBeVisible();
    await expectAccessible(page, testInfo, "learn-checkpoint-ready");

    await page.getByRole("link", { name: "Start the checkpoint" }).click();
    await expectAccessible(page, testInfo, "checkpoint-intro");
    await page.getByRole("button", { name: "Start the checkpoint" }).click();
    await expect(page.locator("[data-exercise-id]")).toBeVisible();
    await expectAccessible(page, testInfo, "checkpoint-question");
    await playTest(page);
    await expect(page.getByRole("heading", { name: "Unit crowned!" })).toBeVisible();
    await expectAccessible(page, testInfo, "checkpoint-crowned");

    await page.goto("/learn");
    await expect(page.getByText("Unit crowned").first()).toBeVisible();
    await expectAccessible(page, testInfo, "learn-crowned");
  });

  test("failing screens: checkpoint and test-out", async ({ page }, testInfo) => {
    test.slow();
    const email = await signUpFreshLearner(page);
    await page.getByRole("link", { name: "Jump here?" }).first().click();
    await expectAccessible(page, testInfo, "test-out-intro");
    await page.getByRole("button", { name: "Start the test" }).click();
    await playTest(page, { wrongFrom: 0 });
    await expect(page.getByRole("heading", { name: "Not this time" })).toBeVisible();
    await expectAccessible(page, testInfo, "test-out-failed");

    await finishUnit(email, 1);
    await page.goto("/learn");
    await page.getByRole("link", { name: "Start the checkpoint" }).click();
    await page.getByRole("button", { name: "Start the checkpoint" }).click();
    await playTest(page, { wrongFrom: 0 });
    await expect(page.getByRole("heading", { name: "Not quite yet" })).toBeVisible();
    await expectAccessible(page, testInfo, "checkpoint-failed");
  });

  // Pagbati's first lesson teaches no pattern, so the card is scanned on the e2e grammar fixture's lesson.
  test.describe("a grammar lesson", () => {
    test.beforeAll(createGrammarFixture);
    test.afterAll(removeGrammarFixture);

    for (const theme of THEMES)
      test(`the grammar card (${theme})`, async ({ page }, testInfo) => {
        await signUpWithTheme(page, theme);
        await page.goto(`/lesson/${FIXTURE.lessonId}`);
        await expect(page.getByRole("button", { name: "Got it — let's try" })).toBeVisible();
        const lookup = page.getByRole("button", { name: "Look up Kumain", exact: true });
        await expect(lookup).toBeVisible();
        await expectAccessible(page, testInfo, `lesson-grammar-card (${theme})`);
        await lookup.click();
        const sheet = page.getByRole("dialog", { name: "Kumain", exact: true });
        await expect(sheet.getByRole("table", { name: new RegExp(FIXTURE.verbRoot) })).toBeVisible();
        await expectAccessible(page, testInfo, `lesson-verb-sheet (${theme})`);
        await sheet.getByRole("button", { name: "Close", exact: true }).click();
        await dismissGrammarCard(page);
      });
  });
});
