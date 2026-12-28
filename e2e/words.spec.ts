/**
 * The Words page. Every learner here is a fresh sign-up whose progress and answers are written
 * directly, so nothing depends on the demo seed, the time of day or the league week.
 */
import { expect, test, type Page } from "@playwright/test";
import { finishFirstLesson, query, signUpFreshLearner } from "./helpers";

/** Marks every lesson of a skill finished for the learner, as if they had played them. */
async function finishSkill(email: string, slug: string) {
  await query(
    `insert into "LessonProgress" ("userId", "lessonId")
     select u.id, l.id from "User" u, "Lesson" l join "Skill" s on s.id = l."skillId"
     where u.email = $1 and s.slug = $2`,
    [email, slug],
  );
}

/** One completed attempt with a wrong first answer to every approved exercise of a skill. */
async function failSkill(email: string, slug: string) {
  await query(
    `with u as (select id from "User" where email = $1),
     a as (
       insert into "LessonAttempt" (id, "userId", kind, status, "exerciseIds")
       select gen_random_uuid()::text, u.id, 'PRACTICE', 'COMPLETED', '{}' from u returning id
     )
     insert into "AttemptAnswer" (id, "attemptId", "exerciseId", correct, answer)
     select gen_random_uuid()::text, a.id, e.id, false, '{}'::jsonb
     from a, "Exercise" e join "Lesson" l on l.id = e."lessonId" join "Skill" s on s.id = l."skillId"
     where s.slug = $2 and e.status = 'APPROVED' and e.type <> 'speak'`,
    [email, slug],
  );
}

const wordCount = async (slug: string) =>
  Number(
    (
      await query<{ n: string }>(
        `select count(*) n from "Word" w join "Skill" s on s.id = w."skillId" where s.slug = $1`,
        [slug],
      )
    )[0].n,
  );

const rows = (page: Page) => page.getByRole("list", { name: "Words" }).getByRole("listitem");

test.describe("words", () => {
  test("a fresh learner has none until a lesson is finished, then sees its words with audio", async ({ page }) => {
    test.slow();
    await signUpFreshLearner(page);
    await page.goto("/words");
    await expect(page.getByTestId("words-count")).toHaveText("0 words learned");
    await expect(page.getByText("Finish a lesson and its words appear here")).toBeVisible();

    await page.goto("/learn");
    await finishFirstLesson(page);
    const total = await wordCount("pagbati");
    await page.goto("/words");
    await expect(page.getByTestId("words-count")).toContainText(`${total} words learned`);
    await expect(rows(page)).toHaveCount(total);
    await expect(
      rows(page)
        .first()
        .getByRole("button", { name: /^Play: / }),
    ).toBeVisible();
    await expect(page.getByRole("button", { name: "Play: kumusta" })).toBeVisible();
    // Nothing was answered wrongly, so there is nothing weak to practise yet.
    await expect(page.getByRole("button", { name: "Practise weak words" })).toBeDisabled();
  });

  test("search filters by Tagalog or English and the skill filter narrows the list", async ({ page }) => {
    const email = await signUpFreshLearner(page);
    await finishSkill(email, "pagbati");
    await finishSkill(email, "pagkain");
    await page.goto("/words");

    await page.getByLabel("Search").fill("thank you");
    await expect(rows(page)).toHaveCount(1);
    await expect(rows(page).first()).toContainText("salamat");
    await page.getByLabel("Search").fill("magandang");
    await expect(rows(page)).toHaveCount(2);
    await page.getByLabel("Search").fill("zzzz");
    await expect(page.getByText("No words match.")).toBeVisible();

    await page.getByLabel("Search").fill("");
    await page.getByLabel("Skill").selectOption("pagkain");
    await expect(rows(page)).toHaveCount(await wordCount("pagkain"));
    await expect(page.getByRole("button", { name: "Play: salamat" })).toHaveCount(0);
  });

  test("A to Z sorts alphabetically", async ({ page }) => {
    const email = await signUpFreshLearner(page);
    await finishSkill(email, "pagbati");
    await page.goto("/words");
    await page.getByRole("button", { name: "A to Z" }).click();
    await expect(page.getByRole("button", { name: "A to Z" })).toHaveAttribute("aria-pressed", "true");
    await expect(rows(page).first()).toHaveAttribute("data-word", "hindi");
  });

  test("a verb opens its table", async ({ page }) => {
    const email = await signUpFreshLearner(page);
    await finishSkill(email, "pagkain");
    await page.goto("/words");
    await page.getByLabel("Search").fill("kain");
    await page.getByRole("button", { name: "Verb table for kain" }).click();
    await expect(page.getByRole("dialog")).toBeVisible();
    await expect(page.getByRole("dialog").getByRole("table")).toBeVisible();
    await expect(page.getByRole("dialog").getByRole("cell", { name: "kumakain" }).first()).toBeVisible();
  });

  test("Practise weak words starts a session over the words answered wrongly", async ({ page }) => {
    const email = await signUpFreshLearner(page);
    await finishSkill(email, "pagbati");
    await failSkill(email, "pagbati");
    await page.goto("/words");
    await expect(page.getByTestId("words-count")).toContainText("to practise");
    await expect(rows(page).first().getByText("Weak")).toBeVisible();
    await page.getByRole("link", { name: "Practise weak words" }).click();
    await page.waitForURL("**/practice?weak=words");
    await expect(page.locator("[data-exercise-id]")).toBeVisible();
  });
});
