import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import { answerCurrent, dismissGrammarCard, logInAsDemo, query, signUpFreshLearner, waitForNextStep } from "./helpers";

test.describe("core loop", () => {
  test("a new learner signs up, finishes the first lesson and earns XP", async ({ page }) => {
    const email = await signUpFreshLearner(page);
    await page.getByRole("button", { name: /Pagbati/ }).click();
    await page.getByRole("link", { name: "Start lesson" }).click();
    await page.waitForURL("**/lesson/**");

    const seen = new Set<string>();
    let firstWrongDone = false;
    while (!(await page.getByText("Lesson complete!").isVisible())) {
      await dismissGrammarCard(page); // a grammar card can come before the next drill
      // Make one deliberate mistake on the first non-matching exercise to exercise the re-queue.
      const noPenalty =
        (await page.getByText("Match the pairs").isVisible()) ||
        (await page.getByText("Say this sentence").isVisible());
      const wrong = !firstWrongDone && !noPenalty;
      seen.add(await answerCurrent(page, { wrong }));
      if (wrong) {
        await expect(page.getByText("Correct answer:")).toBeVisible();
        firstWrongDone = true;
      }
      await page.getByRole("button", { name: "Continue" }).click();
      // Next exercise or grammar card, or (after a short save) the results screen.
      await waitForNextStep(page, "Lesson complete!");
    }

    expect(seen.size).toBeGreaterThanOrEqual(4); // mixed exercise types
    await expect(page.getByText("+10 XP")).toBeVisible();
    await expect(page.getByText("First time")).toBeVisible();
    await expect(page.getByText("You started a streak.")).toBeVisible();

    const [user] = await query<{ totalXp: number; currentStreak: number; hearts: number }>(
      `select "totalXp", "currentStreak", hearts from "User" where email = $1`,
      [email],
    );
    expect(user).toMatchObject({ totalXp: 15, currentStreak: 1, hearts: 4 });

    await page.getByRole("link", { name: "Continue" }).click();
    await page.waitForURL("**/learn");
    await page.getByRole("button", { name: /Pagbati/ }).click();
    await expect(page.getByRole("link", { name: "Continue" })).toBeVisible(); // lesson 2 unlocked
  });

  test("running out of hearts ends the lesson and shows the refill timer", async ({ page }) => {
    const email = await signUpFreshLearner(page);
    await query(`update "User" set hearts = 1, "heartsUpdatedAt" = now() where email = $1`, [email]);
    await page.getByRole("button", { name: /Pagbati/ }).click();
    await page.getByRole("link", { name: "Start lesson" }).click();
    await page.waitForURL("**/lesson/**");
    await answerCurrent(page, { wrong: true });
    await expect(page.getByText("That was your last heart.")).toBeVisible();
    await page.getByRole("button", { name: "Continue" }).click();
    await expect(page.getByRole("heading", { name: "You’re out of hearts" })).toBeVisible();
    await expect(page.getByText(/Your next one arrives in \d+:\d\d/)).toBeVisible();
  });

  test("locked lessons redirect back to the path", async ({ page }) => {
    await signUpFreshLearner(page);
    const [locked] = await query<{ id: string }>(
      `select l.id from "Lesson" l join "Skill" s on s.id = l."skillId" where s.slug = 'mga-numero' and l."order" = 1`,
    );
    await page.goto(`/lesson/${locked.id}`);
    await page.waitForURL("**/learn");
  });
});

test.describe("screens", () => {
  test("leaderboard, profile and studio render for the demo reviewer", async ({ page }) => {
    await logInAsDemo(page);
    await page.goto("/leaderboard");
    await expect(page.getByRole("heading", { level: 1, name: "Barkada League" })).toBeVisible();
    // The seed puts the demo in that week's cohort; if the run crossed Monday 00:00 UTC it must earn XP to join.
    await expect(page.getByText(/Demo Learner \(you\)|Join by earning XP this week/)).toBeVisible();

    await page.goto("/profile");
    await expect(page.getByRole("heading", { name: "Demo Learner" })).toBeVisible();
    await expect(page.getByText(/active days in the last 12 weeks/)).toBeVisible();

    await page.goto("/studio");
    await expect(page.getByRole("heading", { name: "Content studio" })).toBeVisible();
    await page.getByRole("link", { name: /Pamimili/ }).click();
    await expect(page.getByRole("heading", { name: /Lesson 1/ })).toBeVisible();
  });

  test("the studio is hidden from regular learners", async ({ page }) => {
    await signUpFreshLearner(page);
    const res = await page.goto("/studio");
    expect(res?.status()).toBe(404);
  });

  test("settings save the daily goal", async ({ page }) => {
    const email = await signUpFreshLearner(page);
    await page.goto("/profile");
    await page.getByLabel(/Serious: 30 XP/).check();
    await page.getByRole("button", { name: "Save settings" }).click();
    await expect(page.getByText("Saved.")).toBeVisible();
    const [user] = await query<{ dailyGoalXp: number }>(`select "dailyGoalXp" from "User" where email = $1`, [email]);
    expect(user.dailyGoalXp).toBe(30);
  });

  test("signed-out visitors see the landing page and can't reach the app", async ({ page }) => {
    await page.goto("/");
    await expect(page.getByRole("heading", { name: "Learn Tagalog five minutes at a time." })).toBeVisible();
    await page.goto("/learn");
    await page.waitForURL("**/login**");
  });
});

test.describe("richer lessons", () => {
  test("spaced review brings back a due mistake and clears it after recall", async ({ page }) => {
    const email = await signUpFreshLearner(page);
    const [missed] = await query<{ exerciseId: string }>(
      `with history as (
        select learner.id as "userId", lesson.id as "lessonId", exercise.id as "exerciseId"
        from "User" learner
        cross join "Skill" skill
        join "Lesson" lesson on lesson."skillId" = skill.id
        join "Exercise" exercise on exercise."lessonId" = lesson.id
        where learner.email = $1 and skill.slug = 'pagbati' and lesson."order" = 1
          and exercise.type = 'select_translation' and exercise.status = 'APPROVED'
        order by exercise."order" limit 1
      ), progress as (
        insert into "LessonProgress" ("userId", "lessonId") select "userId", "lessonId" from history
      ), attempt as (
        insert into "LessonAttempt" (id, "userId", "lessonId", status, "startedAt", "completedAt")
        select $2, "userId", "lessonId", 'COMPLETED', now() - interval '2 days', now() - interval '2 days'
        from history returning id
      )
      insert into "AttemptAnswer" (id, "attemptId", "exerciseId", correct, answer, "createdAt")
      select $3, attempt.id, history."exerciseId", false, '{}', now() - interval '2 days'
      from attempt cross join history returning "exerciseId"`,
      [email, randomUUID(), randomUUID()],
    );

    await page.reload();
    await expect(page.getByText("1 exercise due")).toBeVisible();
    await page.getByRole("link", { name: "Review now" }).click();
    await expect(page.locator("[data-exercise-id]")).toHaveAttribute("data-exercise-id", missed.exerciseId);
    await answerCurrent(page);
    await page.getByRole("button", { name: "Continue" }).click();
    await expect(page.getByRole("heading", { name: "Practice complete!" })).toBeVisible();
    await page.getByRole("link", { name: "Continue" }).click();
    await expect(page.getByText("Nothing due yet.")).toBeVisible();
    await page.goto("/practice?review=due");
    await expect(page.getByRole("heading", { name: "You’re caught up on spaced review" })).toBeVisible();
  });

  async function finishLesson(page: import("@playwright/test").Page) {
    while (!(await page.getByText(/Lesson complete!|Practice complete!/).isVisible())) {
      await answerCurrent(page);
      await page.getByRole("button", { name: "Continue" }).click();
      await waitForNextStep(page, /Lesson complete!|Practice complete!/);
    }
  }

  test("practice reviews a finished skill and wins back a heart", async ({ page }) => {
    const email = await signUpFreshLearner(page);
    await page.getByRole("button", { name: /Pagbati/ }).click();
    await page.getByRole("link", { name: "Start lesson" }).click();
    await page.waitForURL("**/lesson/**");
    await finishLesson(page);
    await query(`update "User" set hearts = 2, "heartsUpdatedAt" = now() where email = $1`, [email]);

    await page.goto("/learn");
    await page.getByRole("button", { name: /Pagbati/ }).click();
    await page.getByRole("link", { name: "Practise" }).click();
    await page.waitForURL("**/practice?skill=**");
    await finishLesson(page);
    await expect(page.getByText("Heart won back")).toBeVisible();
    const [user] = await query<{ hearts: number }>(`select hearts from "User" where email = $1`, [email]);
    expect(user.hearts).toBe(3);
  });

  test("skill pages show original tips, flashcards and conversations", async ({ page }) => {
    await logInAsDemo(page); // conversations appear once the lesson is finished
    await page.goto("/skills/pagbati");
    const tipsHeading = page.getByRole("heading", { name: "Tips" });
    await expect(tipsHeading).toBeVisible();
    // Scoped to the Tips card: the skill's grammar cards may also talk about po.
    await expect(tipsHeading.locator("..").getByText(/Add po to a sentence/)).toBeVisible();
    // The card's accessible name is its visible text, front and back.
    const card = page.getByRole("button", { name: /Tap to see the meaning/ });
    await card.click();
    await expect(page.getByRole("button", { name: /Tap to see the Tagalog/ })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Conversations" })).toBeVisible();
  });

  test("the pronunciation guide is reachable from the first unit", async ({ page }) => {
    await signUpFreshLearner(page);
    await page.getByRole("link", { name: "Hear the sounds of Tagalog" }).click();
    await expect(page.getByRole("heading", { name: "Sounds of Tagalog" })).toBeVisible();
    await expect(page.getByRole("button", { name: /Play: salamat/ })).toBeVisible();
  });
});

test("Tala replies in Tagalog in the chat (offline tutor)", async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(window, "SpeechRecognition", {
      configurable: true,
      value: class {
        lang = "";
        onresult?: (event: { results: { transcript: string }[][] }) => void;
        onend?: () => void;
        start() {}
        stop() {
          this.onresult?.({ results: [[{ transcript: this.lang === "fil-PH" ? "Marco" : "Wrong language" }]] });
          this.onend?.();
        }
      },
    });
  });
  await signUpFreshLearner(page);
  await page.getByRole("link", { name: "Chat" }).first().click();
  await expect(page.getByRole("heading", { name: "Chat with Tala" })).toBeVisible();
  const input = page.getByLabel("Message in Tagalog");
  await input.fill("Ako si");
  await page.getByRole("button", { name: "Speak message" }).click();
  await expect(page.getByRole("button", { name: "Send", exact: true })).toBeDisabled();
  await page.getByRole("button", { name: "Stop recording" }).click();
  await expect(input).toHaveValue("Ako si Marco");
  await expect(page.getByText(/Ikinagagalak kitang makilala, Marco!/)).toBeHidden();
  await input.fill("Ako si Marco.");
  await page.getByRole("button", { name: "Send", exact: true }).click();
  await expect(page.getByText(/Ikinagagalak kitang makilala, Marco!/)).toBeVisible();
  await page.getByRole("button", { name: "Show translation" }).last().click();
  await expect(page.getByText(/Nice to meet you, Marco!/)).toBeVisible();
});

test("the market role-play takes a spoken or typed reply and gives feedback at the end", async ({ page }) => {
  // A headless browser has no microphone. Exercise the transcript and editing path before sending.
  await page.addInitScript(() => {
    Object.defineProperty(window, "SpeechRecognition", {
      configurable: true,
      value: class {
        lang = "";
        onresult?: (event: { results: { transcript: string }[][] }) => void;
        onend?: () => void;
        start() {
          this.onresult?.({
            results: [[{ transcript: this.lang === "fil-PH" ? "May mangga ba kayo" : "Wrong language" }]],
          });
          this.onend?.();
        }
        stop() {}
      },
    });
  });
  await signUpFreshLearner(page);
  await page.goto("/chat");
  await page.getByRole("link", { name: "Try the market role-play" }).click();
  await expect(page.getByRole("heading", { name: "Sa Palengke" })).toBeVisible();
  await expect(page.getByText("Good morning! What are you looking for?")).toBeHidden();

  const input = page.getByRole("textbox", { name: "Your reply in Tagalog" });
  await page.getByRole("button", { name: "Speak reply" }).click();
  await expect(input).toHaveValue("May mangga ba kayo");
  const send = async (reply: string) => {
    await input.fill(reply);
    await page.getByRole("button", { name: "Send", exact: true }).click();
  };

  await send("May mangga po ba kayo?");
  await expect(page.getByRole("button", { name: /^Play: Ubos na po ang mangga/ })).toBeVisible();
  await send("Magkano po ang pinya?");
  await expect(page.getByRole("button", { name: /^Play: Apatnapung piso/ })).toBeVisible();
  await send("Sige po, kukunin ko.");
  await expect(page.getByRole("heading", { name: "Role-play complete" })).toBeVisible();
  await expect(page.getByText("You chose an alternative and asked the price.")).toBeVisible();
  await expect(page.getByText("You agreed to buy the fruit.")).toBeVisible();

  await page.getByRole("button", { name: "Try again" }).click();
  await expect(input).toHaveValue("");
  await expect(page.getByRole("button", { name: /^Play: Magandang umaga/ })).toBeVisible();
});
