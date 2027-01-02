/**
 * E2E helpers: sign-up/sign-in flows and a database lookup of correct answers. The browser
 * never receives answers (by design), so tests read them from Postgres instead. Emailed links
 * are read from the test outbox file the server writes (`EMAIL_PROVIDER=test`).
 */
import { expect, type Page } from "@playwright/test";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import pg from "pg";
import { parseStoryPayload, type StoryPayload, type StoryQuestion } from "../src/lib/content/story-schema";
import { tokenize } from "../src/lib/grammar/tokenize";

/** The words of a line as the story player's tiles show them (display spelling, no punctuation). */
const tokenWords = (tl: string) =>
  tokenize(tl)
    .filter((t) => t.word)
    .map((t) => t.text);

const DATABASE_URL = process.env.DATABASE_URL ?? "postgresql://tagalingo:tagalingo@localhost:5433/tagalingo";

export async function query<T extends pg.QueryResultRow>(sql: string, params: unknown[] = []): Promise<T[]> {
  const client = new pg.Client({ connectionString: DATABASE_URL });
  await client.connect();
  try {
    return (await client.query<T>(sql, params)).rows;
  } finally {
    await client.end();
  }
}

/**
 * Forget the per-IP log-in, sign-up, forgot-password and verification-resend counts. The server rate-limits
 * those per client address, and the whole suite shares one, so each flow starts from an empty IP bucket. The
 * limits themselves stay on and the per-email limits are untouched. Safe because the suite runs with one worker.
 */
export async function clearIpBuckets() {
  await query(
    `DELETE FROM "RateLimitBucket"
     WHERE key LIKE 'login:ip:%' OR key LIKE 'signup:ip:%' OR key LIKE 'forgot:ip:%' OR key LIKE 'verify:ip:%'`,
  );
}

/**
 * The path and query (`/reset-password?token=…`) of the newest emailed link to `to`, waiting for it to arrive:
 * the server sends after the response, so the line can land a moment after the page updates. Read from the
 * JSON-lines file the server's test transport appends to; the server and this process need the same
 * `EMAIL_PROVIDER=test` and `EMAIL_OUTBOX_FILE`.
 */
export async function emailedLink(to: string, path: "/reset-password" | "/verify-email"): Promise<string> {
  const file = process.env.EMAIL_OUTBOX_FILE;
  if (!file) throw new Error("Set EMAIL_PROVIDER=test and EMAIL_OUTBOX_FILE for both the server and the tests");
  let found = "";
  await expect
    .poll(
      () => {
        const lines = fs.existsSync(file) ? fs.readFileSync(file, "utf8").trim().split("\n").filter(Boolean) : [];
        const link = new RegExp(`https?://[^/\\s]+(${path}\\?token=[A-Za-z0-9_.-]+)`);
        const links = lines
          .map((l) => JSON.parse(l) as { to: string; text: string })
          .filter((m) => m.to === to)
          .map((m) => link.exec(m.text)?.[1])
          .filter((l): l is string => Boolean(l));
        found = links.at(-1) ?? "";
        return found;
      },
      { message: `an email to ${to} with a ${path} link` },
    )
    .not.toBe("");
  return found;
}

/**
 * Sign up a new learner. Sign-up lands on the onboarding questions; by default they are skipped, so the
 * learner arrives on the path as every other spec expects. Pass `{ onboard: true }` to stay on onboarding.
 */
export async function signUpFreshLearner(page: Page, { onboard = false } = {}) {
  await clearIpBuckets();
  const email = `e2e-${Date.now()}-${Math.floor(Math.random() * 1e6)}@example.test`;
  await page.goto("/signup");
  await page.getByLabel("Your name").fill("E2E Learner");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill("correct-horse-battery");
  await page.getByRole("button", { name: "Create account" }).click();
  await page.waitForURL("**/onboarding");
  if (!onboard) {
    await page.getByRole("button", { name: "Skip for now" }).click();
    await page.waitForURL("**/learn");
  }
  return email;
}

export async function logInAsDemo(page: Page) {
  await clearIpBuckets();
  await page.goto("/login");
  await page.getByRole("button", { name: "Try the demo account" }).click();
  await page.waitForURL("**/learn");
}

type ExerciseRow = { id: string; type: string; payload: Record<string, unknown> };

/** More cards than this before one exercise means the player is stuck, not that there is a lot to read. */
const MAX_CARDS_IN_A_ROW = 5;

/** The button that dismisses a grammar card shown before a pattern's first drill. */
const gotItButton = (page: Page) => page.getByRole("button", { name: "Got it — let's try" });

/**
 * Wait for the next step of a lesson or practice session, which is an exercise, a grammar card or
 * (when `finished` is given and the session is over) the results text. Grammar cards can appear before
 * any drill that practises a pattern the learner has not seen, so waiting for `[data-exercise-id]`
 * alone times out on them.
 */
export async function waitForNextStep(page: Page, finished?: string | RegExp) {
  const next = page.locator("[data-exercise-id]").or(gotItButton(page));
  await expect(finished ? next.or(page.getByText(finished)) : next).toBeVisible();
}

/**
 * Dismiss any grammar cards showing, so the exercise behind them is the one on screen. An exercise
 * tagged with two newly taught patterns is preceded by two cards in a row, so keep clicking (bounded).
 */
export async function dismissGrammarCard(page: Page) {
  const gotIt = gotItButton(page);
  await waitForNextStep(page);
  for (let cards = 0; cards < MAX_CARDS_IN_A_ROW && (await gotIt.isVisible()); cards++) {
    await gotIt.click();
    await waitForNextStep(page);
  }
  await expect(page.locator("[data-exercise-id]")).toBeVisible();
}

/** Answer whatever exercise is on screen (dismissing a grammar card first). `wrong` deliberately answers incorrectly (not for match pairs). */
export async function answerCurrent(page: Page, { wrong = false } = {}) {
  await dismissGrammarCard(page);
  const host = page.locator("[data-exercise-id]");
  const id = await host.getAttribute("data-exercise-id");
  const [ex] = await query<ExerciseRow>(`select id, type, payload from "Exercise" where id = $1`, [id]);
  const p = ex.payload as Record<string, never>;
  switch (ex.type) {
    case "select_translation":
    case "fill_blank":
    case "listen_select":
    case "dialogue": {
      const options = p.options as string[];
      const idx = wrong ? (Number(p.answerIndex) + 1) % options.length : Number(p.answerIndex);
      await page.getByRole("radio").nth(idx).click();
      break;
    }
    case "type_translation":
      await page.getByRole("textbox").fill(wrong ? "mali" : (p.answers as string[])[0]);
      break;
    case "word_bank": {
      const bank = page.getByLabel("Word bank");
      const tokens = wrong ? [(p.distractors as string[])[0] ?? "x"] : (p.answer as string[]);
      for (const t of tokens) await bank.getByRole("button", { name: t, exact: true }).first().click();
      break;
    }
    case "conjugate":
      await page.getByRole("textbox", { name: "Your answer" }).fill(wrong ? "mali" : (p.answers as string[])[0]);
      break;
    case "find_root":
      if (p.mode === "choice") {
        const options = p.options as string[];
        const idx = options.indexOf(p.root as string);
        await page
          .getByRole("radio")
          .nth(wrong ? (idx + 1) % options.length : idx)
          .click();
      } else await page.getByRole("textbox", { name: "The root" }).fill(wrong ? "mali" : (p.root as string));
      break;
    case "transform":
      if (p.mode === "type") {
        await page
          .getByRole("textbox", { name: "Your answer" })
          .fill(wrong ? "mali" : (p.answers as string[][])[0].join(" "));
      } else {
        const bank = page.getByLabel("Word bank");
        const tokens = wrong ? [(p.distractors as string[])[0] ?? "x"] : (p.answers as string[][])[0];
        for (const t of tokens) await bank.getByRole("button", { name: t, exact: true }).first().click();
      }
      break;
    case "paradigm": {
      // Tiles fill the hidden cells in table order; a wrong answer puts a distractor in the first one.
      const cells = p.cells as { value: string; hidden: boolean }[];
      const values = cells.filter((c) => c.hidden).map((c) => c.value);
      if (wrong) values[0] = (p.distractors as string[])[0] ?? values[1] ?? values[0];
      const bank = page.getByLabel("Word bank");
      for (const v of values) await bank.getByRole("button", { name: v, exact: true }).first().click();
      break;
    }
    case "speak":
      // Headless browsers have no microphone: use the no-penalty skip, which submits straight away.
      await page
        .getByRole("button", { name: /Can’t speak now|^Continue$/ })
        .first()
        .click();
      return ex.type;
    case "match_pairs":
      for (const pair of p.pairs as { tl: string; en: string }[]) {
        await page.getByRole("button", { name: pair.tl, exact: true }).click();
        await page.getByRole("button", { name: pair.en, exact: true }).click();
      }
      break;
  }
  if (ex.type !== "match_pairs") await page.getByRole("button", { name: "Check" }).click();
  return ex.type;
}

/** The learner's calendar day `daysAgo` days back in their own timezone (as the app counts days). */
export async function localDay(email: string, daysAgo = 0): Promise<string> {
  const [{ timezone }] = await query<{ timezone: string }>(`select timezone from "User" where email = $1`, [email]);
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: timezone }).format(new Date());
  const d = new Date(`${today}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - daysAgo);
  return d.toISOString().slice(0, 10);
}

/** Credits `amount` gems to a learner through one QUEST ledger row, as `src/test/ledger.ts` does. */
export async function grantGems(email: string, amount: number) {
  await query(
    `with u as (update "User" set gems = gems + $2 where email = $1 returning id, gems)
     insert into "GemTransaction" (id, "userId", amount, reason, "sourceKey", day, "balanceAfter")
     select gen_random_uuid()::text, id, $2, 'QUEST', 'quest:test:' || gen_random_uuid()::text, '2000-01-01', gems from u`,
    [email, amount],
  );
}

/** Finishes the first Pagbati lesson from /learn, answering everything correctly, and waits for the results. */
export async function finishFirstLesson(page: Page) {
  await page.getByRole("button", { name: /Pagbati/ }).click();
  await page.getByRole("link", { name: "Start lesson" }).click();
  await page.waitForURL("**/lesson/**");
  while (!(await page.getByText("Lesson complete!").isVisible())) {
    await answerCurrent(page);
    await page.getByRole("button", { name: "Continue" }).click();
    await waitForNextStep(page, "Lesson complete!");
  }
}

const DAY_MS = 86_400_000;

/** Monday 00:00 UTC of the league week containing `d`. */
export function mondayOf(d: Date): Date {
  const start = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
  start.setUTCDate(start.getUTCDate() - ((start.getUTCDay() + 6) % 7));
  return start;
}

/**
 * Put a learner and some rivals in one league cohort of a week `weeksAgo` weeks back, with the given weekly XP.
 * Everything is relative to the time the test runs, never to when the database was seeded, so a test that
 * crosses the Monday 00:00 UTC boundary still holds. A cohort two or more weeks back is always settleable;
 * one from last week only becomes settleable five minutes into the new week.
 */
export async function seedLeagueWeek(opts: {
  userId: string;
  weeksAgo: number;
  tier: number;
  xp: number;
  rivalXps: number[];
}): Promise<{ week: string }> {
  const start = mondayOf(new Date(Date.now() - opts.weeksAgo * 7 * DAY_MS));
  const week = start.toISOString().slice(0, 10);
  // Inside the week even when it began a minute ago.
  const at = new Date(start.getTime() + Math.min(2 * DAY_MS, (Date.now() - start.getTime()) / 2));
  const cohortId = `cohort-${randomUUID()}`;
  const members = [{ id: opts.userId, xp: opts.xp }];
  for (const [i, xp] of opts.rivalXps.entries()) {
    const id = `rival-${randomUUID()}`;
    await query(`insert into "User" (id, email, name, "passwordHash", "leagueTier") values ($1, $2, $3, 'x', $4)`, [
      id,
      `${id}@example.test`,
      `Rival ${i + 1}`,
      opts.tier,
    ]);
    members.push({ id, xp });
  }
  await query(`insert into "LeagueCohort" (id, week, tier, size) values ($1, $2, $3, $4)`, [
    cohortId,
    week,
    opts.tier,
    members.length,
  ]);
  for (const m of members) {
    await query(`insert into "LeagueMembership" ("userId", week, tier, "cohortId") values ($1, $2, $3, $4)`, [
      m.id,
      week,
      opts.tier,
      cohortId,
    ]);
    await query(
      `insert into "XpEvent" (id, "userId", amount, reason, "createdAt") values ($1, $2, $3, 'lesson', ($4::timestamptz at time zone 'UTC'))`,
      [
        randomUUID(),
        m.id,
        m.xp,
        at.toISOString(), // the column has no zone: pass UTC explicitly, not the test machine's local time
      ],
    );
  }
  return { week };
}

/** The id of the learner with this email. */
export async function userIdOf(email: string): Promise<string> {
  const [row] = await query<{ id: string }>(`select id from "User" where email = $1`, [email]);
  return row.id;
}

/** Marks every lesson of a skill finished for the learner, as if they had played them. */
export async function finishSkill(email: string, slug: string) {
  await query(
    `insert into "LessonProgress" ("userId", "lessonId")
     select u.id, l.id from "User" u, "Lesson" l join "Skill" s on s.id = l."skillId"
     where u.email = $1 and s.slug = $2`,
    [email, slug],
  );
}

/** One completed attempt with a wrong first answer to every approved exercise of a skill. */
export async function failSkill(email: string, slug: string) {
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

/** Sign out by dropping the session cookie, so the next flow starts as a stranger. */
export async function signOut(page: Page) {
  await page.context().clearCookies();
}

/** Log in with the password `signUpFreshLearner` uses. */
export async function logInAs(page: Page, email: string) {
  await clearIpBuckets();
  await page.goto("/login");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill("correct-horse-battery");
  await page.getByRole("button", { name: "Log in" }).click();
  await page.waitForURL("**/learn");
}

/** Give a learner a distinct, searchable username (the app generates `e2elearner` plus digits for everyone). */
export async function setUsername(email: string, username: string) {
  await query(`update "User" set username = $2 where email = $1`, [email, username]);
}

/** A username no earlier run used: `prefix` plus a random suffix, 20 characters at most. */
export const uniqueUsername = (prefix: string) => `${prefix}${randomUUID().replaceAll("-", "").slice(0, 8)}`;

/** Marks every lesson of unit `order` finished (as played) for the learner. */
export async function finishUnit(email: string, order: number) {
  await query(
    `insert into "LessonProgress" ("userId", "lessonId")
     select u.id, l.id from "User" u, "Lesson" l join "Skill" s on s.id = l."skillId" join "Unit" n on n.id = s."unitId"
     where u.email = $1 and n."order" = $2`,
    [email, order],
  );
}

const TEST_DONE = /You placed into|Unit crowned|Checkpoint passed|Not quite yet|You jumped to|Not this time/;

/**
 * Answer a placement, checkpoint or test-out from its first question to its results screen. `wrongFrom`
 * answers every question from that index on with "I don’t know" (default: all right). Waits for each question to give
 * way to the next one, and returns how many were asked.
 */
export async function playTest(page: Page, { wrongFrom = Infinity } = {}) {
  const done = page.getByRole("heading", { name: TEST_DONE });
  let asked = 0;
  for (;;) {
    await expect(page.locator("[data-exercise-id]").or(done)).toBeVisible();
    if (await done.isVisible()) return asked;
    const id = await page.locator("[data-exercise-id]").getAttribute("data-exercise-id");
    // A wrong answer is "I don’t know": it grades wrong for every exercise type, with no guessing at tiles.
    if (asked >= wrongFrom) await page.getByRole("button", { name: "I don’t know" }).click();
    else await answerCurrent(page);
    asked++;
    await expect(page.locator(`[data-exercise-id="${id}"]`)).toBeHidden();
  }
}

/** The served version of a story, read from Postgres: the browser never receives its answers. */
export async function storyPayload(slug: string): Promise<StoryPayload> {
  const [row] = await query<{ payload: unknown }>(
    `select v.payload from "StoryVersion" v join "Story" s on s.id = v."storyId"
     where s.slug = $1 and v.status = 'APPROVED'`,
    [slug],
  );
  return parseStoryPayload(row.payload);
}

/** Unlocks a unit's stories for the learner: marks the unit's first lesson finished. */
export async function unlockStories(email: string, unitSlug: string) {
  await query(
    `insert into "LessonProgress" ("userId", "lessonId")
     select u.id, l.id from "User" u, "Lesson" l join "Skill" s on s.id = l."skillId" join "Unit" un on un.id = s."unitId"
     where u.email = $1 and un.slug = $2
     order by s."order", l."order" limit 1
     on conflict do nothing`,
    [email, unitSlug],
  );
}

/** Answers the question on screen (`[data-story-step]`) and checks it; `wrong` sends a wrong answer instead. */
export async function answerStoryQuestion(page: Page, payload: StoryPayload, { wrong = false } = {}) {
  const host = page.locator("[data-story-step]");
  const step = Number(await host.getAttribute("data-story-step"));
  const question = payload.steps[step] as StoryQuestion;
  const radio = (name: string) => host.getByRole("radio", { name, exact: true });
  switch (question.type) {
    case "meaning":
      await radio(wrong ? question.options.find((o) => o !== question.answer)! : question.answer).click();
      break;
    case "missing_word":
      await radio(wrong ? question.options.find((o) => o !== question.blank)! : question.blank).click();
      break;
    case "order": {
      const words = tokenWords(question.tl);
      const bank = host.getByRole("group", { name: "Word bank" });
      for (const word of wrong ? [...words].reverse() : words)
        await bank.getByRole("button", { name: word, exact: true }).first().click();
      break;
    }
    case "match_speakers": {
      const speakers = new Map(payload.speakers.map((s) => [s.id, s.name]));
      for (const [i, q] of question.quotes.entries()) {
        const id = wrong && i === 0 ? payload.speakers.find((s) => s.id !== q.speaker)!.id : q.speaker;
        await host
          .getByRole("group", { name: `“${q.tl}”` })
          .getByRole("radio", { name: speakers.get(id) })
          .check();
      }
      break;
    }
  }
  await page.getByRole("button", { name: "Check" }).click();
  await expect(page.getByRole("status").filter({ hasText: wrong ? "Not quite" : "Tama!" })).toBeVisible();
}

/**
 * Reads a story from its open reader to the results screen, answering every question right; `wrongFirst`
 * answers the first question wrong once before getting it right.
 */
export async function readStory(page: Page, slug: string, { wrongFirst = false } = {}) {
  const payload = await storyPayload(slug);
  let wrongLeft = wrongFirst;
  for (;;) {
    const ready = page.getByRole("button", { name: /^(Continue|Finish)$/ }).and(page.locator(":enabled"));
    await expect(page.locator("[data-story-step]").or(ready)).toBeVisible();
    if (await page.locator("[data-story-step]").isVisible()) {
      if (wrongLeft) await answerStoryQuestion(page, payload, { wrong: true });
      wrongLeft = false;
      await answerStoryQuestion(page, payload);
    }
    const next = page.getByRole("button", { name: /^(Continue|Finish)$/ });
    const finish = (await next.textContent()) === "Finish";
    await next.click();
    if (finish) break;
  }
  await expect(page.getByRole("heading", { name: "Story complete!" })).toBeVisible({ timeout: 20_000 });
}
