/**
 * Onboarding, placement, unit checkpoints and jump-ahead, end to end. Answers are read from Postgres
 * (the browser never has them). Tests are time-independent: the hourly test-out limit is only checked
 * by asking twice in a row.
 */
import { expect, test } from "@playwright/test";
import { PLACEMENT_RIGHT_TO_KNOW } from "../src/lib/game/assessment";
import { finishUnit, logInAsDemo, playTest, query, signUpFreshLearner } from "./helpers";

type UserRow = {
  onboardedAt: Date | null;
  learningReason: string | null;
  dailyGoalXp: number;
  totalXp: number;
  gems: number;
};
const userOf = async (email: string) =>
  (
    await query<UserRow>(
      `select "onboardedAt", "learningReason", "dailyGoalXp", "totalXp", gems from "User" where email = $1`,
      [email],
    )
  )[0];

test.describe("onboarding", () => {
  test("a new learner answers three questions and starts the first lesson", async ({ page }) => {
    const email = await signUpFreshLearner(page, { onboard: true });
    await expect(page.getByRole("heading", { name: "Why are you learning Tagalog?" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Continue" })).toBeDisabled();
    await page.getByRole("radio", { name: "Travel" }).check();
    await page.getByRole("button", { name: "Continue" }).click();

    await expect(page.getByRole("heading", { name: /How much do you want to learn/ })).toBeFocused();
    await page.getByRole("button", { name: "Back" }).click();
    await expect(page.getByRole("radio", { name: "Travel" })).toBeChecked();
    await page.getByRole("button", { name: "Continue" }).click();
    await page.getByRole("radio", { name: /Serious/ }).check();
    await page.getByRole("button", { name: "Continue" }).click();

    await expect(page.getByRole("heading", { name: "How much Tagalog do you know?" })).toBeVisible();
    await page.getByRole("radio", { name: /I’m new/ }).check();
    await page.getByRole("button", { name: "Let’s go" }).click();
    await page.waitForURL("**/lesson/**");
    await expect(page.locator("[data-exercise-id]").or(page.getByRole("button", { name: /Got it/ }))).toBeVisible();

    expect(await userOf(email)).toMatchObject({ learningReason: "travel", dailyGoalXp: 30 });
    expect((await userOf(email)).onboardedAt).not.toBeNull();
    // Done for good: the path no longer asks.
    await page.goto("/learn");
    await expect(page.getByRole("heading", { level: 1 })).toBeAttached();
    await page.goto("/onboarding");
    await page.waitForURL("**/learn");
  });

  test("Skip for now keeps the defaults", async ({ page }) => {
    const email = await signUpFreshLearner(page, { onboard: true });
    await page.getByRole("button", { name: "Skip for now" }).click();
    await page.waitForURL("**/learn");
    expect(await userOf(email)).toMatchObject({ learningReason: null, dailyGoalXp: 20 });
    expect((await userOf(email)).onboardedAt).not.toBeNull();
  });

  test("the path sends a learner who hasn't onboarded to the questions", async ({ page }) => {
    await signUpFreshLearner(page, { onboard: true });
    await page.goto("/learn");
    await page.waitForURL("**/onboarding");
  });
});

test.describe("placement", () => {
  test("answering everything right places the learner beyond Unit 1, with no XP or gems", async ({ page }) => {
    const email = await signUpFreshLearner(page, { onboard: true });
    await page.getByRole("radio", { name: "Family or heritage" }).check();
    await page.getByRole("button", { name: "Continue" }).click();
    await page.getByRole("button", { name: "Continue" }).click();
    await page.getByRole("radio", { name: /Find my level/ }).check();
    await page.getByRole("button", { name: "Let’s go" }).click();
    await page.waitForURL("**/placement");
    await page.getByRole("button", { name: "Start the test" }).click();

    // Units that can host questions: the ones with approved, testable (not speak or match_pairs) exercises.
    const [{ n, last }] = await query<{ n: string; last: number }>(
      `select count(*) n, max("order") last from "Unit" u where exists (
         select 1 from "Exercise" e join "Lesson" l on l.id = e."lessonId" join "Skill" s on s.id = l."skillId"
         where s."unitId" = u.id and e.status = 'APPROVED' and e.type::text not in ('speak', 'match_pairs'))`,
    );
    // A perfect run asks two questions in every unit but the last, then stops, and places into the last unit.
    expect(await playTest(page)).toBe(PLACEMENT_RIGHT_TO_KNOW * (Number(n) - 1));
    await expect(page.getByRole("heading", { name: `You placed into Unit ${last}` })).toBeVisible();
    const [counts] = await query<{ placed: string; played: string }>(
      `select count(*) filter (where p.source = 'PLACEMENT') placed, count(*) filter (where p.source = 'PLAYED') played
       from "LessonProgress" p join "User" u on u.id = p."userId" where u.email = $1`,
      [email],
    );
    expect(Number(counts.placed)).toBeGreaterThan(0);
    expect(Number(counts.played)).toBe(0);
    expect(await userOf(email)).toMatchObject({ totalXp: 0, gems: 0 });

    await page.getByRole("link", { name: "Go to my path" }).click();
    await page.waitForURL("**/learn#unit-*");
    // The placed-over units are open: nothing before the placed unit says "Locked".
    await expect(page.getByRole("button", { name: /Pagbati: Complete/ })).toBeVisible();
  });

  test("answering nothing places the learner in Unit 1 and unlocks nothing", async ({ page }) => {
    const email = await signUpFreshLearner(page);
    await page.goto("/placement");
    await page.getByRole("button", { name: "Start the test" }).click();
    // Failing Unit 1 ends the test after two questions instead of running the full length.
    expect(await playTest(page, { wrongFrom: 0 })).toBe(2);
    await expect(page.getByRole("heading", { name: "You placed into Unit 1" })).toBeVisible();
    const [{ n }] = await query<{ n: string }>(
      `select count(*) n from "LessonProgress" p join "User" u on u.id = p."userId" where u.email = $1`,
      [email],
    );
    expect(Number(n)).toBe(0);
  });
});

test.describe("unit checkpoints", () => {
  test("finishing a unit unlocks its checkpoint; passing crowns it and pays once", async ({ page }) => {
    const email = await signUpFreshLearner(page);
    // Unit 2's checkpoint is not open yet (its lessons are unplayed), and Unit 1's is locked until it's done.
    await expect(page.getByText("finish every lesson in this unit to unlock it").first()).toBeVisible();
    await finishUnit(email, 1);
    await page.goto("/learn");
    const card = page.getByRole("region", { name: "Unit 1 checkpoint" });
    await expect(card).toContainText("earn 20 gems");
    await card.getByRole("link", { name: "Start the checkpoint" }).click();
    await page.waitForURL("**/checkpoint/**");
    await page.getByRole("button", { name: "Start the checkpoint" }).click();

    expect(await playTest(page)).toBe(15);
    await expect(page.getByRole("heading", { name: "Unit crowned!" })).toBeVisible();
    await expect(page.getByText(/\+\d+ gems/).first()).toBeVisible();
    const [{ crowns }] = await query<{ crowns: string }>(
      `select count(*) crowns from "UnitCrown" c join "User" u on u.id = c."userId" where u.email = $1`,
      [email],
    );
    expect(Number(crowns)).toBe(1);
    const [{ paid, ledger }] = await query<{ paid: string; ledger: string }>(
      `select count(*) filter (where t.reason = 'CHECKPOINT') paid, coalesce(sum(t.amount), 0) ledger
       from "GemTransaction" t join "User" u on u.id = t."userId" where u.email = $1`,
      [email],
    );
    expect(Number(paid)).toBe(1);
    expect(Number((await userOf(email)).gems)).toBe(Number(ledger));
    expect((await userOf(email)).totalXp).toBe(0);

    await page.getByRole("link", { name: "Back to the path" }).click();
    await page.waitForURL("**/learn#unit-*");
    await expect(page.getByText("Unit crowned").first()).toBeVisible();

    // Retaking passes without paying again.
    await page.getByRole("link", { name: "Retake the checkpoint" }).click();
    await page.getByRole("button", { name: "Start the checkpoint" }).click();
    await playTest(page);
    await expect(page.getByRole("heading", { name: "Checkpoint passed" })).toBeVisible();
    const [{ after }] = await query<{ after: string }>(
      `select count(*) filter (where t.reason = 'CHECKPOINT') after
       from "GemTransaction" t join "User" u on u.id = t."userId" where u.email = $1`,
      [email],
    );
    expect(Number(after)).toBe(1);
  });

  test("failing a checkpoint crowns nothing", async ({ page }) => {
    const email = await signUpFreshLearner(page);
    await finishUnit(email, 1);
    await page.goto("/learn");
    await page.getByRole("link", { name: "Start the checkpoint" }).click();
    await page.getByRole("button", { name: "Start the checkpoint" }).click();
    await playTest(page, { wrongFrom: 4 });
    await expect(page.getByRole("heading", { name: "Not quite yet" })).toBeVisible();
    await expect(page.getByRole("link", { name: "Try the checkpoint again" })).toBeVisible();
    const [{ crowns }] = await query<{ crowns: string }>(
      `select count(*) crowns from "UnitCrown" c join "User" u on u.id = c."userId" where u.email = $1`,
      [email],
    );
    expect(Number(crowns)).toBe(0);
  });

  test("the demo's crowned Unit 1 shows its trophy", async ({ page }) => {
    await logInAsDemo(page);
    await expect(page.getByText("Unit crowned").first()).toBeVisible();
  });
});

test.describe("jump ahead", () => {
  test("passing the test-out opens every lesson before the unit; a second try waits an hour", async ({ page }) => {
    const email = await signUpFreshLearner(page);
    await page.getByRole("link", { name: "Jump here?" }).first().click();
    await page.waitForURL("**/test-out/**");
    const url = page.url();
    await expect(page.getByRole("heading", { name: /Jump to Unit 2/ })).toBeVisible();
    await page.getByRole("button", { name: "Start the test" }).click();
    await playTest(page);
    await expect(page.getByRole("heading", { name: "You jumped to Unit 2" })).toBeVisible();
    const [{ placed }] = await query<{ placed: string }>(
      `select count(*) placed from "LessonProgress" p join "User" u on u.id = p."userId"
       where u.email = $1 and p.source = 'PLACEMENT'`,
      [email],
    );
    expect(Number(placed)).toBeGreaterThan(0);
    expect(await userOf(email)).toMatchObject({ totalXp: 0, gems: 0 });

    // Unit 2 is open now, so there is nothing to jump to; asking again is refused outright.
    await page.goto(url);
    await page.getByRole("button", { name: "Start the test" }).click();
    await expect(page.getByRole("alert").filter({ hasText: /already open|try this test again/ })).toBeVisible();
  });

  test("a failed test-out unlocks nothing and cannot be retried at once", async ({ page }) => {
    const email = await signUpFreshLearner(page);
    await page.getByRole("link", { name: "Jump here?" }).first().click();
    await page.waitForURL("**/test-out/**");
    const url = page.url();
    await page.getByRole("button", { name: "Start the test" }).click();
    await playTest(page, { wrongFrom: 0 });
    await expect(page.getByRole("heading", { name: "Not this time" })).toBeVisible();
    const [{ n }] = await query<{ n: string }>(
      `select count(*) n from "LessonProgress" p join "User" u on u.id = p."userId" where u.email = $1`,
      [email],
    );
    expect(Number(n)).toBe(0);

    await page.goto(url);
    await page.getByRole("button", { name: "Start the test" }).click();
    await expect(page.getByRole("alert").filter({ hasText: "try this test again in" })).toBeVisible();
  });
});
