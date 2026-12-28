/**
 * Daily reminders, end to end: a learner turns them on in the profile (permission, subscription, time), the row is
 * stored, the sender script runs with an outbox in place of the push service and writes the reminder it would send,
 * a second run the same day sends nothing, and turning reminders off removes the subscription. Browsers that can't
 * show reminders, or that block them, get an explanation instead of the switch.
 *
 * Needs VAPID keys in the environment of both the server and this test (CI generates throwaway ones).
 */
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { logInAs, logInAsDemo, query, signUpFreshLearner } from "./helpers";
import { stubPushApi } from "./push-stub";

/** Run `npm run reminders:send` against the e2e database, writing pushes to `outbox`; returns its log. */
function runSender(outbox: string): string {
  return execFileSync(path.join("node_modules", ".bin", "tsx"), ["scripts/send-reminders.ts", "--outbox", outbox], {
    env: process.env,
    encoding: "utf8",
  });
}

function pushesTo(outbox: string, endpoint: string) {
  if (!existsSync(outbox)) return [];
  return readFileSync(outbox, "utf8")
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line) as { endpoint: string; payload: Record<string, string> })
    .filter((p) => p.endpoint === endpoint);
}

const reminderSwitch = (page: Page) => page.getByRole("switch", { name: "Daily reminder" });

test.beforeAll(() => {
  expect(process.env.VAPID_PUBLIC_KEY, "set VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY and VAPID_SUBJECT").toBeTruthy();
});

test("turn reminders on, get one reminder a day, turn them off", async ({ page, context }) => {
  await context.grantPermissions(["notifications"]);
  await stubPushApi(page);
  const email = await signUpFreshLearner(page);
  await page.goto("/profile");

  await expect(reminderSwitch(page)).not.toBeChecked();
  // Times stop at 23:00, so the scheduler always has a run left before midnight.
  await expect(page.getByLabel("Reminder time")).toHaveAttribute("max", "23:00");
  // Midnight has always passed, so the reminder is due as soon as the sender runs.
  await page.getByLabel("Reminder time").fill("00:00");
  await reminderSwitch(page).click();
  await expect(
    page.getByRole("status").filter({ hasText: "Reminders are on. They come at or soon after 00:00" }),
  ).toBeVisible();

  const [row] = await query<{ endpoint: string; reminderMinutes: number; failureCount: number }>(
    `select s.endpoint, u."reminderMinutes", s."failureCount"
       from "PushSubscription" s join "User" u on u.id = s."userId" where u.email = $1`,
    [email],
  );
  expect(row.endpoint).toMatch(/^https:\/\/fcm\.googleapis\.com\/fcm\/send\/e2e-/);
  expect(row).toMatchObject({ reminderMinutes: 0, failureCount: 0 });

  // The switch stays on after a reload: this browser's subscription is the one stored.
  await page.reload();
  await expect(reminderSwitch(page)).toBeChecked();

  const outbox = path.join(mkdtempSync(path.join(tmpdir(), "tagalingo-reminders-")), "pushes.jsonl");
  expect(runSender(outbox)).toMatch(/reminders: \d+ learners/);
  const pushes = pushesTo(outbox, row.endpoint);
  expect(pushes).toHaveLength(1);
  expect(pushes[0].payload).toMatchObject({ url: "/learn", tag: "daily-reminder", kind: "start" });
  expect(pushes[0].payload.body).toContain("A short lesson starts a new streak.");
  const [{ lastReminderAt }] = await query<{ lastReminderAt: Date | null }>(
    `select "lastReminderAt" from "User" where email = $1`,
    [email],
  );
  expect(lastReminderAt).not.toBeNull();
  const [sub] = await query<{ lastSuccessAt: Date | null }>(
    `select "lastSuccessAt" from "PushSubscription" where endpoint = $1`,
    [row.endpoint],
  );
  expect(sub.lastSuccessAt).not.toBeNull();

  // Once a day: a second run sends nothing more.
  runSender(outbox);
  expect(pushesTo(outbox, row.endpoint)).toHaveLength(1);

  await reminderSwitch(page).click();
  await expect(page.getByRole("status").filter({ hasText: "Reminders are off on all your devices." })).toBeVisible();
  expect(await query(`select 1 from "PushSubscription" where endpoint = $1`, [row.endpoint])).toEqual([]);
});

test("the reminder time can be changed while reminders are on", async ({ page }) => {
  await stubPushApi(page, { permission: "granted" });
  const email = await signUpFreshLearner(page);
  await page.goto("/profile");
  await reminderSwitch(page).click();
  await expect(page.getByRole("status").filter({ hasText: "Reminders are on." })).toBeVisible();

  const time = page.getByLabel("Reminder time");
  await time.focus();
  // Keyboard only: Chromium's time field (en-US: hours, minutes, AM/PM) takes typed digits and a letter.
  await page.keyboard.type("0730A");
  await expect(time).toHaveValue("07:30");
  // Tab leaves the time field's own sub-fields first, then reaches the button.
  const save = page.getByRole("button", { name: "Save time" });
  for (let i = 0; i < 4 && !(await save.evaluate((el) => el === document.activeElement)); i++) {
    await page.keyboard.press("Tab");
  }
  await expect(save).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(
    page.getByRole("status").filter({ hasText: "Saved. Reminders now come at or soon after 07:30." }),
  ).toBeVisible();
  const [{ reminderMinutes }] = await query<{ reminderMinutes: number }>(
    `select "reminderMinutes" from "User" where email = $1`,
    [email],
  );
  expect(reminderMinutes).toBe(7 * 60 + 30);
});

test("a browser without push support gets an explanation, not a switch", async ({ page }) => {
  await page.addInitScript(() => {
    // Imitates Safari outside the Home Screen, which has no push API.
    Reflect.deleteProperty(window, "PushManager");
  });
  await signUpFreshLearner(page);
  await page.goto("/profile");
  await expect(page.getByText("This browser can’t show reminders from websites.")).toBeVisible();
  await expect(reminderSwitch(page)).toHaveCount(0);
});

test("blocked notifications are explained, with where to allow them", async ({ page }) => {
  await stubPushApi(page, { permission: "denied" });
  await signUpFreshLearner(page);
  await page.goto("/profile");
  await expect(page.getByText("Notifications are blocked for Tagalingo.")).toBeVisible();
  await expect(reminderSwitch(page)).toHaveCount(0);
});

test("the shared demo account explains that it can't get reminders", async ({ page }) => {
  await stubPushApi(page, { permission: "granted" });
  await logInAsDemo(page);
  await page.goto("/profile");
  await expect(page.getByText("The shared demo account can’t get reminders.")).toBeVisible();
  await expect(reminderSwitch(page)).toHaveCount(0);
});

test("another browser sees that reminders are on elsewhere, and can turn them off everywhere", async ({
  page,
  browser,
}) => {
  await stubPushApi(page, { permission: "granted" });
  const email = await signUpFreshLearner(page);
  await page.goto("/profile");
  await reminderSwitch(page).click();
  await expect(page.getByRole("status").filter({ hasText: "Reminders are on." })).toBeVisible();

  const other = await browser.newContext();
  try {
    const second = await other.newPage();
    await stubPushApi(second, { permission: "granted" });
    await logInAs(second, email);
    await second.goto("/profile");
    await expect(second.getByText("Reminders are on for 1 other device.")).toBeVisible();
    await expect(reminderSwitch(second)).not.toBeChecked();
    await second.getByRole("button", { name: "Turn off on all devices" }).click();
    await expect(
      second.getByRole("status").filter({ hasText: "Reminders are off on all your devices." }),
    ).toBeVisible();
    expect(
      await query(`select 1 from "PushSubscription" s join "User" u on u.id = s."userId" where u.email = $1`, [email]),
    ).toEqual([]);
  } finally {
    await other.close();
  }
});
