/**
 * Error and not-found pages, and the public legal pages.
 *
 * Signed-out visitors are redirected away from unknown paths by the proxy, so the 404 is checked as
 * a signed-in learner. The error boundaries have no e2e: no real route throws on user input (bad ids
 * become 404s, the lesson player reports action failures in-page), and a test-only throwing route would
 * be a production backdoor. `src/components/error-screen.test.ts` covers their content instead.
 */
import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import { logInAsDemo } from "./helpers";

test.describe("error pages", () => {
  test("an unknown URL shows the 404 page with status 404", async ({ page }) => {
    await logInAsDemo(page);
    const response = await page.goto("/no-such-page");
    expect(response?.status()).toBe(404);
    await expect(page.getByRole("heading", { name: "Wala rito." })).toBeVisible();
    await expect(page).toHaveTitle(/Page not found/);
    await expect(page.getByRole("link", { name: "Back to your path" })).toHaveAttribute("href", "/learn");
    const results = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"]).analyze();
    expect(results.violations).toEqual([]);
  });

  test("an unknown skill keeps the app navigation around the 404", async ({ page }) => {
    await logInAsDemo(page);
    const response = await page.goto("/skills/no-such-skill");
    expect(response?.status()).toBe(404);
    await expect(page.getByRole("heading", { name: "Wala rito." })).toBeVisible();
    await expect(page.getByRole("navigation", { name: "Main" })).toBeVisible();
    // One <main> only: the app frame already has it.
    await expect(page.getByRole("main")).toHaveCount(1);
  });
});

test.describe("legal pages", () => {
  for (const [path, heading] of [
    ["/privacy", "Privacy policy"],
    ["/terms", "Terms of use"],
  ] as const) {
    test(`${path} is public and marked as a draft`, async ({ page }) => {
      const response = await page.goto(path);
      expect(response?.status()).toBe(200);
      expect(page.url()).toContain(path);
      await expect(page.getByRole("heading", { level: 1, name: heading })).toBeVisible();
      await expect(page.getByText(/Draft: not yet reviewed/)).toBeVisible();
      await expect(page.getByText(/Last updated/)).toBeVisible();
    });
  }

  test("sign-up links to both", async ({ page }) => {
    await page.goto("/signup");
    await expect(page.getByRole("link", { name: "Terms", exact: true })).toHaveAttribute("href", "/terms");
    await expect(page.getByRole("link", { name: "Privacy Policy", exact: true })).toHaveAttribute("href", "/privacy");
  });

  test("the landing footer and profile link to both", async ({ page }) => {
    await page.goto("/");
    await expect(page.getByRole("navigation", { name: "Legal" }).getByRole("link", { name: "Privacy" })).toBeVisible();
    await logInAsDemo(page);
    await page.goto("/profile");
    await expect(page.getByRole("link", { name: "Privacy policy" })).toHaveAttribute("href", "/privacy");
    await expect(page.getByRole("link", { name: "Terms", exact: true })).toHaveAttribute("href", "/terms");
  });
});
