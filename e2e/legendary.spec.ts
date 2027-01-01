/**
 * Legendary runs end to end: the path offers one once a unit is finished, the run shows mistakes left
 * instead of hearts and no Explain on the sheet, a pass turns the unit's stops gold, and the fourth
 * mistake ends the run with a retry. The wrong answers can be explained on the end screens.
 */
import { expect, test, type Page } from "@playwright/test";
import { finishUnit, playLegendary, query, signUpFreshLearner } from "./helpers";

async function startRun(page: Page) {
  const email = await signUpFreshLearner(page);
  await finishUnit(email, 1);
  await page.goto("/learn");
  const card = page.getByRole("region", { name: "Unit 1 Legendary" });
  await expect(card).toBeVisible();
  await card.getByRole("link", { name: "Start Legendary" }).click();
  await page.waitForURL("**/legendary/**");
  await expect(page.locator("[data-exercise-id]")).toBeVisible();
  await expect(page.getByLabel("3 mistakes left")).toBeVisible();
  return email;
}

test.describe("Legendary", () => {
  test("a pass with a mistake turns Unit 1 gold, and the mistake can be explained after the run", async ({ page }) => {
    test.slow();
    await startRun(page);
    // No grammar cards or "?" help in a run.
    await expect(page.getByRole("button", { name: /Got it/ })).toHaveCount(0);
    expect(await playLegendary(page, 1)).toBe(1);
    await expect(page.getByRole("heading", { name: "Legendary!" })).toBeVisible();
    await expect(page.getByText("+40 XP")).toBeVisible();

    const review = page.getByRole("region", { name: "Your mistake", exact: true });
    await expect(review.getByRole("listitem")).toHaveCount(1);
    await review.getByRole("button", { name: "Explain" }).click();
    const explanation = review.getByRole("region", { name: "Explanation" });
    await expect(explanation).toBeVisible();
    await expect(explanation.getByText("Explaining…")).toHaveCount(0);
    await expect(explanation.getByText(/Couldn't explain|Answer this exercise first/)).toHaveCount(0);

    await page.goto("/learn");
    await expect(page.getByText("Legendary", { exact: true }).first()).toBeVisible();
    await expect(page.getByRole("button", { name: /: Legendary$/ }).first()).toBeVisible();
    await expect(page.getByRole("region", { name: "Unit 1 Legendary" }).getByRole("link")).toHaveText(
      "Play Legendary again",
    );
  });

  test("the fourth mistake ends the run, and Try again starts a fresh one", async ({ page }) => {
    test.slow();
    const email = await startRun(page);
    expect(await playLegendary(page, 4)).toBe(4);
    await expect(page.getByRole("heading", { name: "So close!" })).toBeVisible();
    await expect(page.getByRole("region", { name: "Your mistakes" }).getByRole("listitem")).toHaveCount(4);
    const [{ n }] = await query<{ n: number }>(
      `select count(*)::int n from "UnitLegendary" l join "User" u on u.id = l."userId" where u.email = $1`,
      [email],
    );
    expect(n).toBe(0);

    await page.getByRole("button", { name: "Try again" }).click();
    await expect(page.locator("[data-exercise-id]")).toBeVisible();
    await expect(page.getByLabel("3 mistakes left")).toBeVisible();
  });

  test("a unit with lessons left has no Legendary button, and its page bounces to the path", async ({ page }) => {
    await signUpFreshLearner(page);
    await expect(page.getByRole("region", { name: "Unit 1 Legendary" })).toHaveCount(0);
    const [unit] = await query<{ id: string }>(`select id from "Unit" where "order" = 1`);
    await page.goto(`/legendary/${unit.id}`);
    await page.waitForURL("**/learn");
  });
});
