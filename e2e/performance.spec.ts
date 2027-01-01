/**
 * Page-weight budgets: how much JavaScript (compressed, as sent over the wire) each key screen
 * loads on a cold visit. Request counts are reported but not budgeted: route prefetching makes
 * them vary from run to run.
 *
 * Each page is opened in a fresh browser context so nothing comes from cache. The test fails
 * when a page goes over its budget, prints a table to the GitHub job summary when
 * GITHUB_STEP_SUMMARY is set, and attaches the numbers as JSON. Budgets sit roughly 15% above
 * the measured size so normal growth passes but a heavy new dependency doesn't; raise one on
 * purpose, in the same PR that explains why.
 */
import fs from "node:fs";
import { expect, test, type Browser, type Page } from "@playwright/test";
import { logInAsDemo, query, signUpFreshLearner } from "./helpers";

const KB = 1024;

type Measurement = { label: string; path: string; jsKb: number; budgetKb: number; requests: number };

/** Load `path` cold in a new context and sum the compressed size of every script it fetched. */
async function measure(browser: Browser, path: string, prepare?: (page: Page) => Promise<void>) {
  // No service worker: one that answers from its cache would report script sizes as unknown (-1), hiding growth.
  const context = await browser.newContext({ serviceWorkers: "block" });
  const page = await context.newPage();
  if (prepare) await prepare(page);
  // A new page in the same context still shares the HTTP cache, so clear it after signing in.
  const cdp = await context.newCDPSession(page);
  await cdp.send("Network.clearBrowserCache");

  const scripts: Promise<number>[] = [];
  let requests = 0;
  page.on("requestfinished", (request) => {
    requests += 1;
    if (request.resourceType() === "script") {
      scripts.push(request.sizes().then((s) => s.responseBodySize));
    }
  });
  await page.goto(path);
  await page.waitForLoadState("networkidle");
  // A redirect (a locked Legendary run bounces to /learn) would silently measure another page.
  expect(new URL(page.url()).pathname, `${path} redirected`).toBe(new URL(path, page.url()).pathname);
  const bytes = (await Promise.all(scripts)).reduce((a, b) => a + b, 0);
  await context.close();
  return { jsKb: Math.round(bytes / KB), requests };
}

/** Markdown table for the GitHub job summary. */
function summaryTable(results: Measurement[]): string {
  const rows = results.map((r) => {
    const status = r.jsKb <= r.budgetKb ? "✅" : "❌";
    const pct = Math.round((r.jsKb / r.budgetKb) * 100);
    return `| ${status} ${r.label} | \`${r.path.replace(/\/lesson\/.+/, "/lesson/…")}\` | ${r.jsKb} KB | ${r.budgetKb} KB (${pct}%) | ${r.requests} |`;
  });
  return [
    "## Page weight",
    "",
    "Compressed JavaScript loaded on a cold visit (desktop).",
    "",
    "| Screen | Path | JavaScript | Budget | Requests |",
    "| --- | --- | --- | --- | --- |",
    ...rows,
    "",
  ].join("\n");
}

test.describe("page weight", () => {
  // Bundles are identical across viewports; measure once.
  test.skip(({ isMobile }) => isMobile, "desktop only");

  test("key screens stay within their JavaScript budgets", async ({ browser }, testInfo) => {
    test.slow(); // twenty cold browser contexts, seventeen of them signed in
    const [lesson] = await query<{ id: string }>(
      `select l.id from "Lesson" l join "Skill" s on s.id = l."skillId" where s.slug = 'pagbati' and l."order" = 1`,
    );
    const [unit] = await query<{ id: string }>(`select id from "Unit" where "order" = 2`);
    const [unit1] = await query<{ id: string }>(`select id from "Unit" where "order" = 1`);
    const pages: { label: string; path: string; budgetKb: number; prepare?: (page: Page) => Promise<void> }[] = [
      { label: "Landing", path: "/", budgetKb: 165 },
      { label: "Log in", path: "/login", budgetKb: 160 },
      // Measured 146 KB each (account-email PR: the shared auth shell plus one small form module; zod stays on the
      // server); budget is that plus 15%.
      { label: "Forgot password", path: "/forgot-password", budgetKb: 168 },
      { label: "Reset password", path: "/reset-password?token=none", budgetKb: 168 },
      { label: "Verify email", path: "/verify-email?token=none", budgetKb: 168 },
      // Measured 144 KB (shared app shell, no page code); budget is that plus 15%.
      { label: "Privacy policy", path: "/privacy", budgetKb: 166 },
      // Measured 143 KB (settings PR: shared shell only); budget is that plus 15%.
      { label: "Offline page", path: "/offline", budgetKb: 165 },
      // Measured 151 KB (settings PR, demo learner); budget is that plus 15%.
      { label: "Profile", path: "/profile", budgetKb: 174, prepare: logInAsDemo },
      // 153 KB with the monthly challenge card (server-rendered, no new client code).
      { label: "Skill path", path: "/learn", budgetKb: 165, prepare: logInAsDemo },
      { label: "Lesson", path: `/lesson/${lesson.id}`, budgetKb: 170, prepare: logInAsDemo },
      // Measured 140 KB (rewards PR); budget is that plus 15%.
      { label: "Shop", path: "/shop", budgetKb: 161, prepare: logInAsDemo },
      // Measured 139 KB (achievements PR); budget is that plus 15%.
      { label: "Achievements", path: "/achievements", budgetKb: 160, prepare: logInAsDemo },
      { label: "Skill page", path: "/skills/pagbati", budgetKb: 165, prepare: logInAsDemo },
      { label: "Leaderboard", path: "/leaderboard", budgetKb: 160, prepare: logInAsDemo },
      // Measured 147 KB each (friends PR: the shared shell plus the follow and copy buttons); budget is that plus 15%.
      // The friend streak sections (their buttons) and the monthly badges brought them to 150 and 151 KB: still inside.
      { label: "Friends", path: "/friends", budgetKb: 169, prepare: logInAsDemo },
      { label: "Public profile", path: "/u/demo_learner", budgetKb: 169, prepare: logInAsDemo },
      { label: "Studio", path: "/studio", budgetKb: 160, prepare: logInAsDemo },
      { label: "Grammar", path: "/grammar", budgetKb: 165, prepare: logInAsDemo },
      // Measured 152 KB of script (Words PR, demo learner); budget is that plus 15%. The row props travel in the
      // HTML, which this check does not count (see ARCHITECTURE "Words page").
      { label: "Words", path: "/words", budgetKb: 175, prepare: logInAsDemo },
      // Measured 156 KB (speed round PR, demo learner, intro screen); budget is that plus 15%.
      { label: "Speed round", path: "/practice/challenge", budgetKb: 179, prepare: logInAsDemo },
      { label: "Market role-play", path: "/chat?scene=market", budgetKb: 203, prepare: logInAsDemo },
      { label: "Market listening", path: "/chat?scene=market-listening", budgetKb: 205, prepare: logInAsDemo },
      { label: "Bus-stop listening", path: "/chat?scene=bus-stop-listening", budgetKb: 205, prepare: logInAsDemo },
      // Measured 147 KB (onboarding PR: the shared app shell plus the flow); budget is that plus 15%.
      {
        label: "Onboarding",
        path: "/onboarding",
        budgetKb: 169,
        prepare: (p) => signUpFreshLearner(p, { onboard: true }).then(() => undefined),
      },
      // Measured 156 KB each (onboarding PR: the shell plus the test player and its exercise views, which a
      // lesson loads too); budget is that plus 15%. The intro screen weighs the same as the questions.
      { label: "Placement test", path: "/placement", budgetKb: 180, prepare: logInAsDemo },
      { label: "Unit checkpoint", path: `/checkpoint/${unit.id}`, budgetKb: 180, prepare: logInAsDemo },
      { label: "Test-out", path: `/test-out/${unit.id}`, budgetKb: 180, prepare: logInAsDemo },
      // Measured 169 KB (Legendary PR: the lesson player plus the end screens it prefetches; a lesson, which loads
      // them only after a run, measures 168 KB); budget is that plus 15%. The demo has
      // finished Unit 1, so the run opens; measuring it starts (and abandons) a run on the demo account.
      { label: "Legendary run", path: `/legendary/${unit1.id}`, budgetKb: 194, prepare: logInAsDemo },
      { label: "Studio grammar", path: "/studio/grammar", budgetKb: 165, prepare: logInAsDemo },
      { label: "Studio verbs", path: "/studio/verbs", budgetKb: 165, prepare: logInAsDemo },
    ];

    const results: Measurement[] = [];
    for (const p of pages) {
      const { jsKb, requests } = await measure(browser, p.path, p.prepare);
      results.push({ label: p.label, path: p.path, jsKb, budgetKb: p.budgetKb, requests });
    }
    await testInfo.attach("page-weight.json", {
      body: JSON.stringify(results, null, 2),
      contentType: "application/json",
    });
    // Only the last attempt writes the summary, so a retry doesn't print the table twice.
    const lastAttempt = testInfo.retry === testInfo.project.retries;
    const passed = results.every((r) => r.jsKb <= r.budgetKb);
    if (process.env.GITHUB_STEP_SUMMARY && (passed || lastAttempt)) {
      fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, summaryTable(results));
    }
    for (const r of results) {
      expect.soft(r.jsKb, `${r.label} (${r.path}) loads ${r.jsKb} KB of JavaScript`).toBeLessThanOrEqual(r.budgetKb);
    }
  });

  test("the spaced review caught-up screen stays within its JavaScript budget", async ({ browser }, testInfo) => {
    const path = "/practice?review=due";
    const budgetKb = 173; // Measured at 150 KB on a cold visit.
    const { jsKb, requests } = await measure(browser, path, logInAsDemo);
    await testInfo.attach("page-weight.json", {
      body: JSON.stringify([{ label: "Spaced review caught up", path, jsKb, budgetKb, requests }], null, 2),
      contentType: "application/json",
    });
    expect(jsKb, `Spaced review loads ${jsKb} KB of JavaScript`).toBeLessThanOrEqual(budgetKb);
  });
});
