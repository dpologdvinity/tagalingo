/**
 * Stories end to end: a unit's story stays locked until its first lesson is done, a read shows lines one at a
 * time with glosses and translations, a wrong answer can be retried, and finishing pays first-read XP once
 * (a replay pays the replay amount) and marks the story read with its best score.
 */
import { expect, test } from "@playwright/test";
import { STORY_XP } from "../src/lib/game/xp";
import { finishFirstLesson, query, readStory, signUpFreshLearner, unlockStories } from "./helpers";

const SLUG = "sa-bahay-ni-lola";

test.describe("stories", () => {
  test("a story unlocks with its unit's first lesson and pays first-read XP once", async ({ page }) => {
    test.slow(); // a lesson and two reads
    const email = await signUpFreshLearner(page);
    await page.goto("/stories");
    await expect(page.getByRole("heading", { name: "Stories", level: 1 })).toBeVisible();
    await expect(page.getByText(/^Finish “Hello and thanks”, the first lesson of Unang Hakbang/)).toBeVisible();
    await expect(page.getByRole("link", { name: /Sa Bahay ni Lola/ })).toHaveCount(0);

    await page.goto("/learn");
    await finishFirstLesson(page);
    await page.goto("/stories");
    await page.getByRole("link", { name: /Sa Bahay ni Lola/ }).click();
    await page.waitForURL(`**/stories/${SLUG}`);
    await readStory(page, SLUG, { wrongFirst: true });
    await expect(page.getByRole("heading", { name: "Story complete!" })).toBeFocused();
    await expect(page.getByText("First read")).toBeVisible();
    await expect(page.getByText("No mistakes")).toHaveCount(0);
    await expect(page.getByText("Storyteller")).toBeVisible();

    const [{ totalXp: afterFirst }] = await query<{ totalXp: number }>(
      `select "totalXp" from "User" where email = $1`,
      [email],
    );
    await page.getByRole("link", { name: "Continue" }).click();
    await page.waitForURL("**/stories");
    await expect(page.getByText(/^Best 4\/5$/)).toBeVisible();

    await page.getByRole("link", { name: /Sa Bahay ni Lola/ }).click();
    await readStory(page, SLUG);
    await expect(page.getByText("Story replay")).toBeVisible();
    const [{ totalXp }] = await query<{ totalXp: number }>(`select "totalXp" from "User" where email = $1`, [email]);
    expect(totalXp - afterFirst).toBe(STORY_XP.replay);
  });

  test("lines show a gloss for a tapped word and a translation on request", async ({ page }) => {
    const email = await signUpFreshLearner(page);
    await unlockStories(email, "unang-hakbang");
    await page.goto(`/stories/${SLUG}`);
    const first = page.getByRole("listitem").first();
    await expect(first.getByText("Narrator")).toBeVisible();

    const word = first.getByRole("button", { name: "bahay", exact: true });
    await word.click();
    await expect(word).toHaveAttribute("aria-expanded", "true");
    await expect(first.getByText(/bahay: house/i)).toBeVisible();

    const toggle = first.getByRole("button", { name: "Show translation" });
    await toggle.press("Enter");
    await expect(first.getByText("Morning at Lola's house.")).toBeVisible();
    await expect(first.getByRole("button", { name: "Hide translation" })).toHaveAttribute("aria-expanded", "true");
    await expect(first.getByRole("button", { name: /^Listen: / })).toBeVisible();

    // Continue brings the next line, which a screen reader hears through the polite live region.
    await page.getByRole("button", { name: "Continue" }).press("Enter");
    await expect(
      page.locator("[aria-live=polite]").filter({ hasText: "Ana: Magandang umaga po, Lola!" }),
    ).toBeAttached();
    await expect(page.getByRole("listitem")).toHaveCount(2);
  });
});
