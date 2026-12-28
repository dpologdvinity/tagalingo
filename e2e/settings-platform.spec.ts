/**
 * Settings and platform features: the Theme setting (saved, rendered by the server with no flash), deleting an
 * account, downloading your data, and the installable app (manifest, service worker, offline page).
 */
import { expect, test } from "@playwright/test";
import { query, signUpFreshLearner } from "./helpers";

test.describe("theme", () => {
  test("choosing Dark persists, and the server renders it on the first response", async ({
    page,
    playwright,
    baseURL,
  }) => {
    await signUpFreshLearner(page);
    await page.goto("/profile");
    await expect(page.locator("html")).not.toHaveAttribute("data-theme", /.*/);
    await page.getByLabel("Dark", { exact: true }).check();
    await page.getByRole("button", { name: "Save settings" }).click();
    await expect(page.getByText("Saved.")).toBeVisible();
    // The save re-renders the layout, so the page turns dark without a reload.
    await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");

    await page.reload();
    await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
    expect(await page.evaluate(() => getComputedStyle(document.body).backgroundColor)).toBe("rgb(14, 23, 38)");

    // No flash: the very first HTML the server sends (no JavaScript has run) already says dark.
    const html = await (await page.request.get("/profile")).text();
    expect(html).toMatch(/<html[^>]*data-theme="dark"/);

    // Signed out, the page follows the device and never carries the learner's choice.
    const anonymous = await playwright.request.newContext({ baseURL });
    expect(await (await anonymous.get("/login")).text()).not.toMatch(/<html[^>]*data-theme/);
    await anonymous.dispose();
  });

  test("Match my device follows the device's setting", async ({ page }) => {
    await page.emulateMedia({ colorScheme: "dark" });
    await page.goto("/login");
    expect(await page.evaluate(() => getComputedStyle(document.body).backgroundColor)).toBe("rgb(14, 23, 38)");
    await page.emulateMedia({ colorScheme: "light" });
    expect(await page.evaluate(() => getComputedStyle(document.body).backgroundColor)).toBe("rgb(238, 245, 244)");
  });

  test("Light wins over a dark device", async ({ page }) => {
    const email = await signUpFreshLearner(page);
    await query(`update "User" set theme = 'light' where email = $1`, [email]);
    await page.emulateMedia({ colorScheme: "dark" });
    await page.goto("/learn");
    await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
    expect(await page.evaluate(() => getComputedStyle(document.body).backgroundColor)).toBe("rgb(238, 245, 244)");
  });
});

test.describe("delete account", () => {
  test("needs the confirmation, then removes the account and signs out", async ({ page }) => {
    const email = await signUpFreshLearner(page);
    await page.goto("/profile");
    await page.getByText("Delete account", { exact: true }).click();
    const confirm = page.getByRole("button", { name: "Delete my account for good" });
    await expect(confirm).toBeDisabled();
    await page.getByLabel(/Type DELETE/).fill("delete me");
    await expect(confirm).toBeDisabled();
    await page.getByLabel(/Type DELETE/).fill("DELETE");
    await confirm.click();

    await page.waitForURL("**/?deleted=1");
    await expect(page.getByRole("status")).toContainText("have been deleted");
    expect(await query(`select 1 from "User" where email = $1`, [email])).toHaveLength(0);
    // Signed out for real: the app pages send the visitor to log in, and the old credentials no longer work.
    await page.goto("/learn");
    await page.waitForURL("**/login**");
    await page.getByLabel("Email").fill(email);
    await page.getByLabel("Password").fill("correct-horse-battery");
    await page.getByRole("button", { name: "Log in" }).click();
    await expect(page.getByText("don't match an account")).toBeVisible();
  });

  test("the shared demo account can't be deleted", async ({ page }) => {
    const { logInAsDemo } = await import("./helpers");
    await logInAsDemo(page);
    await page.goto("/profile");
    await expect(page.getByText("The shared demo account can’t be deleted.")).toBeVisible();
    await expect(page.getByText("Delete account", { exact: true })).toHaveCount(0);
  });
});

test.describe("download my data", () => {
  test("the profile link downloads a JSON file with the learner's email", async ({ page }) => {
    const email = await signUpFreshLearner(page);
    await page.goto("/profile");
    const [download] = await Promise.all([
      page.waitForEvent("download"),
      page.getByRole("link", { name: "Download my data" }).click(),
    ]);
    expect(download.suggestedFilename()).toMatch(/^tagalingo-data-\d{4}-\d{2}-\d{2}\.json$/);
    const data = JSON.parse(await (await import("node:fs/promises")).readFile((await download.path())!, "utf8"));
    expect(data.profile.email).toBe(email);
    expect(data.profile.username).toBeTruthy();
    expect(data.settings.theme).toBe("system");
    expect(JSON.stringify(data)).not.toContain("passwordHash");
    expect(data.following).toEqual({ people: [], notListed: 0 });
  });

  test("signed-out requests are refused", async ({ playwright, baseURL }) => {
    const anonymous = await playwright.request.newContext({ baseURL });
    expect((await anonymous.get("/api/export")).status()).toBe(401);
    await anonymous.dispose();
  });
});

test.describe("installable app", () => {
  test("serves a valid manifest whose icons exist", async ({ request }) => {
    const res = await request.get("/manifest.webmanifest");
    expect(res.status()).toBe(200);
    const manifest = await res.json();
    expect(manifest).toMatchObject({ name: "Tagalingo", start_url: "/learn", display: "standalone", scope: "/" });
    const purposes = manifest.icons.map((i: { purpose: string }) => i.purpose);
    expect(purposes).toContain("maskable");
    for (const icon of manifest.icons as { src: string; type: string }[]) {
      const img = await request.get(icon.src);
      expect(img.status(), icon.src).toBe(200);
      expect(img.headers()["content-type"]).toBe(icon.type);
    }
    expect((await request.get("/apple-touch-icon.png")).status()).toBe(200);
  });

  test("links the manifest and an apple touch icon", async ({ page }) => {
    await page.goto("/login");
    await expect(page.locator('link[rel="manifest"]')).toHaveAttribute("href", "/manifest.webmanifest");
    await expect(page.locator('link[rel="apple-touch-icon"]')).toHaveAttribute("href", /apple-touch-icon\.png/);
  });

  test("the service worker is public, and shows the offline page when the network is gone", async ({
    page,
    context,
    request,
  }) => {
    const sw = await request.get("/sw.js");
    expect(sw.status()).toBe(200);
    expect(sw.headers()["content-type"]).toMatch(/javascript/);
    expect(sw.headers()["cache-control"]).toContain("no-cache");

    await page.goto("/login");
    await page.evaluate(async () => {
      await navigator.serviceWorker.ready;
    });
    // The worker only controls pages loaded after it claims them.
    await page.reload();
    expect(await page.evaluate(() => navigator.serviceWorker.controller !== null)).toBe(true);

    await context.setOffline(true);
    await page.goto("/signup").catch(() => undefined);
    await expect(page.getByRole("heading", { name: "Walang internet." })).toBeVisible();
    await context.setOffline(false);
  });

  test("the service worker never answers API or non-page requests itself", async ({ request }) => {
    const source = await (await request.get("/sw.js")).text();
    // Only GETs are handled, and only navigations and fingerprinted build files.
    expect(source).toContain('request.method !== "GET"');
    expect(source).not.toMatch(/\/api\//);
  });
});
