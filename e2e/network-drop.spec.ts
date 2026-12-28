/**
 * A network drop while the lesson player talks to the server: the answer or completion call fails, the
 * player shows "Connection lost" with a focused Retry button and keeps the learner's answer, and the
 * retry is graded / paid exactly once. The server really processes the dropped request (the response
 * is what gets lost), which is the case where a naive retry would double-charge a heart or XP.
 */
import { expect, test, type Page } from "@playwright/test";
import { answerCurrent, dismissGrammarCard, query, signUpFreshLearner } from "./helpers";

/** Server actions are POSTs carrying a `next-action` header. While `state.drop` is set, let the server
 * process each one but discard its response, as a dropped connection would. */
async function dropServerActionResponses(page: Page) {
  const state = { drop: false, dropped: 0 };
  await page.route("**/lesson/**", async (route) => {
    const req = route.request();
    if (!state.drop || req.method() !== "POST" || !req.headers()["next-action"]) return route.continue();
    await route.fetch();
    state.dropped++;
    await route.abort("connectionreset");
  });
  return state;
}

/** Server actions are POSTs carrying a `next-action` header. While `state.hang` is set they never get a
 * response; `release()` lets every held request through to the server (and answers it late). */
async function hangServerActions(page: Page, { holdPageFetches = false } = {}) {
  const held: (() => Promise<void>)[] = [];
  const state = {
    hang: false,
    get held() {
      return held.length;
    },
    release: async () => {
      state.hang = false;
      await Promise.all(held.splice(0).map((go) => go()));
    },
  };
  await page.route("**/lesson/**", async (route) => {
    const req = route.request();
    const isAction = req.method() === "POST" && Boolean(req.headers()["next-action"]);
    // With `holdPageFetches` the whole network is dead: the RSC fetch of a navigation hangs too.
    const isPageFetch = holdPageFetches && req.method() === "GET" && Boolean(req.headers()["rsc"]);
    if (!state.hang || !(isAction || isPageFetch)) return route.continue();
    held.push(() => route.continue().catch(() => {}));
  });
  return state;
}

async function startFirstLesson(page: Page) {
  const email = await signUpFreshLearner(page);
  await page.getByRole("button", { name: /Pagbati/ }).click();
  await page.getByRole("link", { name: "Start lesson" }).click();
  await page.waitForURL("**/lesson/**");
  return email;
}

const connectionLost = (page: Page) => page.getByRole("alert").filter({ hasText: "Connection lost" });

/** Answer exercises correctly until one that costs a heart when wrong is on screen. */
async function advanceToPenalisedExercise(page: Page) {
  for (;;) {
    await dismissGrammarCard(page);
    const free =
      (await page.getByText("Match the pairs").isVisible()) || (await page.getByText("Say this sentence").isVisible());
    if (!free) return;
    await answerCurrent(page);
    await page.getByRole("button", { name: "Continue" }).click();
  }
}

test.describe("network drop in the lesson player", () => {
  test("a lost answer response shows Retry, keeps the answer and charges one heart once", async ({ page }) => {
    const email = await startFirstLesson(page);
    const net = await dropServerActionResponses(page);
    await advanceToPenalisedExercise(page);

    net.drop = true;
    await answerCurrent(page, { wrong: true });
    await expect(connectionLost(page)).toBeVisible();
    await expect(connectionLost(page)).toHaveCount(1);
    await expect(page.getByRole("button", { name: "Retry" })).toBeFocused();
    expect(net.dropped).toBeGreaterThanOrEqual(2); // the first call plus the automatic retry

    net.drop = false;
    await page.getByRole("button", { name: "Retry" }).click();
    await expect(page.getByText("Correct answer:")).toBeVisible();

    // The server saw the answer several times but graded it once.
    const [row] = await query<{ hearts: number; answers: string }>(
      `select u.hearts, (select count(*) from "AttemptAnswer" a join "LessonAttempt" t on t.id = a."attemptId" where t."userId" = u.id and a.correct = false) as answers from "User" u where u.email = $1`,
      [email],
    );
    expect(row).toMatchObject({ hearts: 4, answers: "1" });
  });

  test("a hung answer request shows Connection lost, and Retry after it is released grades once", async ({ page }) => {
    test.setTimeout(90_000);
    const email = await startFirstLesson(page);
    const net = await hangServerActions(page);
    await advanceToPenalisedExercise(page);

    net.hang = true;
    await answerCurrent(page, { wrong: true });
    // Two 10 s timeouts (the call and its automatic retry); the retry only gets out because the stalled
    // action was abandoned, since Next runs server actions one at a time.
    await expect(connectionLost(page)).toBeVisible({ timeout: 45_000 });
    expect(net.held).toBeGreaterThanOrEqual(2);

    await net.release();
    await page.getByRole("button", { name: "Retry" }).click();
    await expect(page.getByText("Correct answer:")).toBeVisible();

    const [row] = await query<{ hearts: number; answers: string }>(
      `select u.hearts, (select count(*) from "AttemptAnswer" a join "LessonAttempt" t on t.id = a."attemptId" where t."userId" = u.id and a.correct = false) as answers from "User" u where u.email = $1`,
      [email],
    );
    expect(row).toMatchObject({ hearts: 4, answers: "1" });
  });

  test("a hung answer request on a fully dead network shows Connection lost, and Retry after it is released grades once", async ({
    page,
  }) => {
    test.setTimeout(90_000);
    const email = await startFirstLesson(page);
    const net = await hangServerActions(page, { holdPageFetches: true });
    await advanceToPenalisedExercise(page);

    net.hang = true;
    await answerCurrent(page, { wrong: true });
    // Two 10 s timeouts (the call and its automatic retry); the retry only gets out because the stalled
    // action was abandoned, since Next runs server actions one at a time.
    await expect(connectionLost(page)).toBeVisible({ timeout: 45_000 });
    expect(net.held).toBeGreaterThanOrEqual(2);

    await net.release();
    await page.getByRole("button", { name: "Retry" }).click();
    await expect(page.getByText("Correct answer:")).toBeVisible();

    const [row] = await query<{ hearts: number; answers: string }>(
      `select u.hearts, (select count(*) from "AttemptAnswer" a join "LessonAttempt" t on t.id = a."attemptId" where t."userId" = u.id and a.correct = false) as answers from "User" u where u.email = $1`,
      [email],
    );
    expect(row).toMatchObject({ hearts: 4, answers: "1" });
  });

  test("going offline shows a banner and coming back online resumes the check", async ({ page, context }) => {
    await startFirstLesson(page);
    await advanceToPenalisedExercise(page);

    await context.setOffline(true);
    await expect(page.getByRole("status").filter({ hasText: "You’re offline" })).toBeVisible();
    await answerCurrent(page);
    await expect(connectionLost(page)).toBeVisible();

    await context.setOffline(false);
    await expect(page.getByText("Magaling!")).toBeVisible(); // retried by itself
    await expect(connectionLost(page)).toHaveCount(0);
    await expect(page.getByRole("status").filter({ hasText: "You’re offline" })).toHaveCount(0);
  });

  test("a lost completion response retries without losing or doubling XP", async ({ page }) => {
    const email = await startFirstLesson(page);
    const net = await dropServerActionResponses(page);

    const nextStep = page
      .locator("[data-exercise-id]")
      .or(page.getByRole("button", { name: /^Got it/ }))
      .or(connectionLost(page));
    for (;;) {
      await answerCurrent(page);
      // Continue only appears once the answer's response is in, so the flag below can't catch the answer request.
      await expect(page.getByRole("button", { name: "Continue" })).toBeEnabled();
      // Only the last Continue calls the server (the completion); drop that response.
      net.drop = true;
      await page.getByRole("button", { name: "Continue" }).click();
      await expect(nextStep).toBeVisible({ timeout: 30_000 });
      if (await connectionLost(page).isVisible()) break;
      net.drop = false;
    }
    await expect(connectionLost(page)).toBeVisible();
    await expect(page.getByRole("button", { name: "Retry" })).toBeFocused();

    net.drop = false;
    await page.getByRole("button", { name: "Retry" }).click();
    await expect(page.getByText("Lesson complete!")).toBeVisible();

    const [user] = await query<{ totalXp: number; events: string }>(
      `select u."totalXp", (select count(*) from "XpEvent" e where e."userId" = u.id) as events from "User" u where u.email = $1`,
      [email],
    );
    expect(user).toMatchObject({ totalXp: 20, events: "1" }); // a perfect first run, paid once
  });
});
