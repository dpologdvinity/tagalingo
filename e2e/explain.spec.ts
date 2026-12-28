/**
 * "Explain my answer" in the lesson player: the feedback sheet's Explain button opens a short explanation
 * of the answer just checked, by keyboard as well as by tap, without moving the lesson on. Played on the
 * grammar fixture's lesson, whose conjugate drill is tagged with a pattern and backed by a verb table, so
 * the explanation can name the verb form, the pattern and its card.
 */
import { expect, test } from "@playwright/test";
import { createGrammarFixture, FIXTURE, removeGrammarFixture } from "./grammar-fixture";
import { dismissGrammarCard, signUpFreshLearner } from "./helpers";

test.describe("explain my answer", () => {
  test.beforeAll(createGrammarFixture);
  test.afterAll(removeGrammarFixture);

  test("explains a wrong verb form, by keyboard, without leaving the exercise", async ({ page }) => {
    await signUpFreshLearner(page);
    await page.goto(`/lesson/${FIXTURE.lessonId}`);
    await dismissGrammarCard(page);
    const host = page.locator(`[data-exercise-id="${FIXTURE.exercises.conjugate}"]`);
    await expect(host).toBeVisible();
    // The drill asks for the past (kumain); the future is a real but wrong form of the same verb.
    await page.getByRole("textbox", { name: "Your answer" }).fill("kakain");
    await page.getByRole("button", { name: "Check" }).click();
    const proceed = page.getByRole("button", { name: "Continue" });
    await expect(proceed).toBeFocused();

    // Continue has focus; the Explain button sits just before it, and Enter on it must not continue.
    await page.keyboard.press("Shift+Tab");
    const explain = page.getByRole("button", { name: "Explain" });
    await expect(explain).toBeFocused();
    await page.keyboard.press("Enter");
    const panel = page.getByRole("region", { name: "Explanation" });
    await expect(panel).toBeVisible();
    await expect(panel).toContainText("kakain");
    await expect(panel).toContainText("the answer needs the past, kumain");
    await expect(panel).toContainText(FIXTURE.patternTitle);
    const card = panel.getByRole("link", { name: `See the ${FIXTURE.patternTitle} card` });
    await expect(card).toHaveAttribute("href", `/grammar#${FIXTURE.patternSlug}`);
    await expect(card).toHaveAttribute("target", "_blank");
    await expect(host).toBeVisible();
    await expect(explain).toHaveAttribute("aria-expanded", "true");
    // The disclosure sits beside the verdict's live region, so opening it doesn't re-announce the sheet.
    await expect(page.getByRole("status").getByRole("button", { name: "Explain" })).toHaveCount(0);

    await explain.click();
    await expect(explain).toHaveAttribute("aria-expanded", "false");
    await expect(panel).toBeHidden();
    await proceed.click();
    await expect(page.getByRole("button", { name: "Explain" })).toHaveCount(0);
  });
});
