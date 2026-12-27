/**
 * Achievements and celebrations: a first perfect lesson unlocks a badge shown on the results screen
 * and on /achievements (and pays its gems once), the profile card links there, confetti respects the
 * OS's reduced-motion setting, and the sound-effects setting persists.
 */
import { expect, test } from "@playwright/test";
import { finishFirstLesson, logInAsDemo, query, signUpFreshLearner } from "./helpers";

test.describe("achievements", () => {
  test("a first perfect lesson unlocks Sharpshooter on the results and on /achievements", async ({ page }) => {
    const email = await signUpFreshLearner(page);
    await finishFirstLesson(page);

    const unlocked = page.getByRole("status").filter({ hasText: /Achievements? unlocked!/ });
    await expect(unlocked.getByText("Sharpshooter")).toBeVisible();
    await expect(unlocked.getByText("Tier 1").first()).toBeVisible();
    await expect(page.getByTestId("confetti")).toBeVisible(); // a perfect lesson earns a burst

    const rows = await query<{ achievementKey: string; tier: number }>(
      `select a."achievementKey", a.tier from "AchievementUnlock" a join "User" u on u.id = a."userId" where u.email = $1`,
      [email],
    );
    expect(rows).toContainEqual({ achievementKey: "sharpshooter", tier: 1 });

    await page.goto("/achievements");
    const card = page.getByRole("listitem").filter({ hasText: "Sharpshooter" });
    await expect(card).toContainText("Tier 1 of 4");
    await expect(card).toContainText("unlocked");
    await expect(card.getByRole("progressbar", { name: "Sharpshooter progress" })).toHaveAttribute(
      "aria-valuenow",
      "1",
    );
    // Nothing is waiting to be paid: the gems arrived with the lesson.
    await expect(page.getByTestId("pending-gems")).toHaveCount(0);
    const [paid] = await query<{ n: string }>(
      `select count(*) as n from "GemTransaction" t join "User" u on u.id = t."userId"
       where u.email = $1 and t."sourceKey" = 'achievement:sharpshooter:1'`,
      [email],
    );
    expect(Number(paid.n)).toBe(1);
  });

  test("tiers reached but not yet paid show as pending, and loading the page pays nothing", async ({ page }) => {
    const email = await signUpFreshLearner(page);
    await query(`update "User" set "totalXp" = 600 where email = $1`, [email]);
    await page.goto("/achievements");
    await expect(page.getByTestId("pending-gems")).toContainText("15 gems");
    await expect(page.getByRole("listitem").filter({ hasText: "Sage" })).toContainText("Tier 2 of 5");
    const [row] = await query<{ n: string }>(
      `select count(*) as n from "GemTransaction" t join "User" u on u.id = t."userId" where u.email = $1`,
      [email],
    );
    expect(Number(row.n)).toBe(0);
  });

  test("a locked achievement shows no tier and is still listed", async ({ page }) => {
    await signUpFreshLearner(page);
    await page.goto("/achievements");
    const card = page.getByRole("listitem").filter({ hasText: "Wildfire" });
    await expect(card).toContainText("Locked");
    await expect(card).toContainText("Keep a 3-day streak");
  });

  test("the profile shows an achievements card that links to the full list", async ({ page }) => {
    await logInAsDemo(page);
    await page.goto("/profile");
    const card = page.getByRole("heading", { name: "Achievements" });
    await expect(card).toBeVisible();
    await page.getByRole("link", { name: "See all" }).click();
    await page.waitForURL("**/achievements");
    await expect(page.getByRole("heading", { name: "Achievements", level: 1 })).toBeVisible();
  });

  test("confetti stays away when the device asks for reduced motion", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await signUpFreshLearner(page);
    await finishFirstLesson(page);
    await expect(page.getByRole("heading", { name: /Achievements? unlocked!/ })).toBeVisible();
    await expect(page.getByTestId("confetti")).toBeHidden();
  });

  test("the sound-effects setting is on by default and persists", async ({ page }) => {
    const email = await signUpFreshLearner(page);
    await page.goto("/profile");
    const toggle = page.getByLabel(/Sound effects/);
    await expect(toggle).toBeChecked();
    await toggle.uncheck();
    await page.getByRole("button", { name: "Save settings" }).click();
    await expect(page.getByText("Saved.")).toBeVisible();

    await page.reload();
    await expect(page.getByLabel(/Sound effects/)).not.toBeChecked();
    const [user] = await query<{ soundEffects: boolean }>(`select "soundEffects" from "User" where email = $1`, [
      email,
    ]);
    expect(user.soundEffects).toBe(false);

    await page.getByLabel(/Sound effects/).check();
    await page.getByRole("button", { name: "Save settings" }).click();
    await expect(page.getByText("Saved.")).toBeVisible();
    await page.reload();
    await expect(page.getByLabel(/Sound effects/)).toBeChecked();
  });
});
