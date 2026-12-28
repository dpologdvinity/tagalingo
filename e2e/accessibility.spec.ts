/**
 * Accessibility: every screen passes axe-core's WCAG 2.2 A/AA rules on desktop and mobile.
 *
 * Pages are scanned after they settle, signed out, as the demo reviewer, and mid-lesson
 * (an exercise, then its feedback panel) and on a grammar card, as a fresh learner. A failure lists each violated rule
 * with the offending elements; the full axe results are attached to the test report.
 */
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page, type TestInfo } from "@playwright/test";
import { createGrammarFixture, FIXTURE, removeGrammarFixture } from "./grammar-fixture";
import {
  answerCurrent,
  dismissGrammarCard,
  finishFirstLesson,
  finishSkill,
  logInAsDemo,
  query,
  signUpFreshLearner,
} from "./helpers";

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
  test("public pages", async ({ page }, testInfo) => {
    for (const path of ["/", "/login", "/signup", "/privacy", "/terms"] as const) {
      await page.goto(path);
      await page.waitForLoadState("networkidle");
      await expectAccessible(page, testInfo, path);
    }
  });

  test("signed-in pages", async ({ page }, testInfo) => {
    test.slow(); // a dozen or more pages, each loaded and scanned
    await logInAsDemo(page);
    const [skill] = await query<{ id: string }>(`select id from "Skill" where slug = 'pagbati'`);
    // A rival the demo follows, so the profile, its follower list and a search result have real people in them.
    const [friend] = await query<{ username: string }>(
      `select u.username from "Follow" f join "User" u on u.id = f."followeeId" join "User" d on d.id = f."followerId"
       where d.email = 'demo@tagalingo.app' order by f."createdAt" desc limit 1`,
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
      await expectAccessible(page, testInfo, path);
    }
  });

  test("the results screen with an achievement unlocked", async ({ page }, testInfo) => {
    test.slow();
    await signUpFreshLearner(page);
    await finishFirstLesson(page);
    await expect(page.getByRole("heading", { name: /Achievements? unlocked!/ })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Lesson complete!" })).toBeFocused();
    await expectAccessible(page, testInfo, "results-with-unlock");
  });

  test("the speed round board and its results", async ({ page }, testInfo) => {
    test.setTimeout(150_000);
    const email = await signUpFreshLearner(page);
    await finishSkill(email, "pagbati");
    await page.goto("/practice/challenge");
    await page.getByRole("button", { name: "Start" }).click();
    await expect(page.locator("button[lang=tl]").first()).toBeVisible();
    await expectAccessible(page, testInfo, "speed-round-board");
    await expect(page.getByRole("heading", { name: "Time’s up!" })).toBeVisible({ timeout: 90_000 });
    await expectAccessible(page, testInfo, "speed-round-results");
  });

  test("spaced review caught-up screen", async ({ page }, testInfo) => {
    await logInAsDemo(page);
    await page.goto("/practice?review=due");
    await expect(page.getByRole("heading", { name: "You’re caught up on spaced review" })).toBeVisible();
    await expectAccessible(page, testInfo, "spaced-review-caught-up");
  });

  test("a lesson: exercise and feedback", async ({ page }, testInfo) => {
    await signUpFreshLearner(page);
    await page.getByRole("button", { name: /Pagbati/ }).click();
    await page.getByRole("link", { name: "Start lesson" }).click();
    await page.waitForURL("**/lesson/**");
    await expect(page.locator("[data-exercise-id]")).toBeVisible();
    await expectAccessible(page, testInfo, "lesson-exercise");

    await answerCurrent(page, { wrong: true });
    await expect(page.getByRole("button", { name: "Continue" })).toBeVisible();
    await expectAccessible(page, testInfo, "lesson-feedback");
  });

  // Pagbati's first lesson teaches no pattern, so the card is scanned on the e2e grammar fixture's lesson.
  test.describe("a grammar lesson", () => {
    test.beforeAll(createGrammarFixture);
    test.afterAll(removeGrammarFixture);

    test("the grammar card", async ({ page }, testInfo) => {
      await signUpFreshLearner(page);
      await page.goto(`/lesson/${FIXTURE.lessonId}`);
      await expect(page.getByRole("button", { name: "Got it — let's try" })).toBeVisible();
      const lookup = page.getByRole("button", { name: "Look up Kumain", exact: true });
      await expect(lookup).toBeVisible();
      await expectAccessible(page, testInfo, "lesson-grammar-card");
      await lookup.click();
      const sheet = page.getByRole("dialog", { name: "Kumain", exact: true });
      await expect(sheet.getByRole("table", { name: new RegExp(FIXTURE.verbRoot) })).toBeVisible();
      await expectAccessible(page, testInfo, "lesson-verb-sheet");
      await sheet.getByRole("button", { name: "Close", exact: true }).click();
      await dismissGrammarCard(page);
    });
  });
});
