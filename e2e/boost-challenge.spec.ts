/**
 * Double XP and the speed round, through the real UI. The round's length comes from the server
 * (`CHALLENGE_SECONDS`, 10 in CI, 60 when unset), so the tests wait for the clock instead of assuming
 * a number. The server's own checks (too early, too late, capped, replay) are covered by the
 * integration tests: a browser cannot forge a finish, so nothing here tries to.
 */
import { expect, test, type Page } from "@playwright/test";
import { finishFirstLesson, finishSkill, grantGems, query, signUpFreshLearner } from "./helpers";

/** Tagalog -> English for every word the pagbati skill teaches, straight from the database. */
async function pagbatiMeanings(): Promise<Map<string, string>> {
  const rows = await query<{ tagalog: string; english: string }>(
    `select w.tagalog, w.english from "Word" w join "Skill" s on s.id = w."skillId"
     where s.slug = 'pagbati' and w."lessonOrder" is not null`,
  );
  return new Map(rows.map((r) => [r.tagalog, r.english]));
}

/** Match `count` pairs on the open board using only the keyboard: focus a tile, press Enter or Space. */
async function matchPairs(page: Page, count: number, meanings: Map<string, string>) {
  for (let i = 0; i < count; i++) {
    const tagalog = (await page.locator('button[lang="tl"]').first().textContent()) ?? "";
    await page.getByRole("button", { name: tagalog, exact: true }).focus();
    await page.keyboard.press("Enter");
    await page.getByRole("button", { name: meanings.get(tagalog)!, exact: true }).focus();
    await page.keyboard.press("Space");
    await expect(page.getByTestId("challenge-score")).toHaveText(String(i + 1));
    // The tiles keep their DOM nodes (keyed by slot), so a match never drops focus to the page.
    await expect(page.locator("button:focus")).toHaveCount(1);
  }
}

test.describe("Double XP", () => {
  test("buying a boost doubles the XP of the next lesson and the header counts it down", async ({ page }) => {
    test.slow();
    const email = await signUpFreshLearner(page);
    await grantGems(email, 100);
    await page.goto("/shop");
    await page.getByRole("button", { name: "Buy for 100 gems" }).click();
    await expect(page.getByRole("status").filter({ hasText: "Double XP for 15 minutes" })).toBeVisible();
    // The header chip names the minutes left; the item can't be bought twice.
    await expect(page.getByRole("link", { name: /^Double XP boost, \d+ minutes? left$/ }).first()).toBeVisible();
    await expect(page.getByText("Your boost is already running")).toBeVisible();
    await expect(page.getByRole("button", { name: "Buy for 100 gems" })).toBeDisabled();

    await page.goto("/learn");
    await finishFirstLesson(page);
    // A perfect first lesson is 20 XP; the boost adds the same again.
    await expect(page.getByText("2× XP boost")).toBeVisible();
    await expect(page.getByText("+20 XP").first()).toBeVisible();
    await expect(page.getByText("XP earned").locator("xpath=following-sibling::dd")).toHaveText("40");
    const events = await query<{ reason: string; amount: number }>(
      `select e.reason, e.amount from "XpEvent" e join "User" u on u.id = e."userId" where u.email = $1 order by e.reason`,
      [email],
    );
    expect(events).toEqual([
      { reason: "boost", amount: 20 },
      { reason: "lesson", amount: 20 },
    ]);
  });

  test("an ended boost shows no chip and can be bought again", async ({ page }) => {
    const email = await signUpFreshLearner(page);
    await grantGems(email, 100);
    await query(`update "User" set "xpBoostUntil" = now() - interval '1 minute' where email = $1`, [email]);
    await page.goto("/shop");
    await expect(page.getByRole("link", { name: /Double XP boost/ })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Buy for 100 gems" })).toBeEnabled();
  });
});

test.describe("speed round", () => {
  test("a learner without enough words cannot start", async ({ page }) => {
    await signUpFreshLearner(page);
    await page.goto("/practice/challenge");
    await expect(page.getByText(/Finish a few lessons first/)).toBeVisible();
    await expect(page.getByRole("button", { name: "Start" })).toBeDisabled();
  });

  test("a round is played with the keyboard, scored by the server and recorded as a best", async ({ page }) => {
    test.setTimeout(150_000);
    const email = await signUpFreshLearner(page);
    await finishSkill(email, "pagbati");
    const meanings = await pagbatiMeanings();

    await page.goto("/learn");
    await expect(page.getByRole("heading", { name: "Speed round" })).toBeVisible();
    await page.getByRole("link", { name: "Play" }).click();
    await page.waitForURL("**/practice/challenge");
    await page.getByRole("button", { name: "Start" }).click();
    await expect(page.getByRole("status")).toContainText("Round started");
    // Start unmounted, so focus moves to the first tile for keyboard play.
    await expect(page.locator("button[lang=tl]").first()).toBeFocused();
    await matchPairs(page, 6, meanings);

    // Time runs out on its own; the server pays and the screen celebrates a first best.
    await expect(page.getByRole("heading", { name: "New best!" })).toBeVisible({ timeout: 90_000 });
    await expect(page.getByText("Pairs matched").locator("xpath=following-sibling::dd")).toHaveText("6");
    await expect(page.getByText("XP earned").locator("xpath=following-sibling::dd")).toHaveText("3");

    const [round] = await query<{ score: number; xpAwarded: number; finishedAt: Date | null }>(
      `select r.score, r."xpAwarded", r."finishedAt" from "ChallengeRound" r join "User" u on u.id = r."userId" where u.email = $1`,
      [email],
    );
    expect(round).toMatchObject({ score: 6, xpAwarded: 3 });
    expect(round.finishedAt).not.toBeNull();

    // The best shows on the path, and a lower round is not a new best.
    await page.getByRole("link", { name: "Back to the path" }).click();
    await page.waitForURL("**/learn");
    await expect(page.getByText(/Your best: 6\./)).toBeVisible();
    await page.goto("/practice/challenge");
    await page.getByRole("button", { name: "Start" }).click();
    await matchPairs(page, 2, meanings);
    await expect(page.getByRole("heading", { name: "Time’s up!" })).toBeVisible({ timeout: 90_000 });
    await expect(page.getByText("Your best is 6.")).toBeVisible();
  });
});
