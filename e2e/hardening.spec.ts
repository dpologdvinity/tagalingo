/**
 * Launch hardening: log-in rate limiting, the health route and security response headers.
 * Limits are fully on here (the suite runs `next start` in production mode); tests clear the
 * per-IP buckets first so they never use up another test's allowance.
 */
import { expect, test, type Page } from "@playwright/test";
import { clearIpBuckets, signUpFreshLearner } from "./helpers";

const LIMIT_COPY = /^Too many attempts\. Try again in \d+ minutes?\.$/;

/** Eleven wrong passwords for `email` on a fresh page; returns the copy the eleventh attempt shows. */
async function elevenWrongPasswords(page: Page, email: string) {
  await clearIpBuckets();
  await page.goto("/login");
  /** Submit one wrong password and wait for the server action to answer, so no attempt is dropped. */
  const attempt = async (n: number) => {
    await page.getByLabel("Email").fill(email);
    await page.getByLabel("Password").fill(`wrong-password-${n}`);
    const answered = page.waitForResponse((r) => r.request().method() === "POST" && r.url().endsWith("/login"));
    await page.getByRole("button", { name: "Log in" }).click();
    await answered;
  };
  for (let n = 1; n <= 10; n++) await attempt(n);
  await expect(page.getByText("That email and password don't match an account.")).toBeVisible();
  await attempt(11);
  const alert = page.getByRole("alert").filter({ hasText: "Too many attempts" });
  await expect(alert).toHaveText(LIMIT_COPY);
  return (await alert.textContent())?.replace(/\d+/, "N");
}

test("eleven wrong passwords trip the log-in limit with the same copy for a real and an unknown email", async ({
  page,
  browser,
}) => {
  const unknown = await elevenWrongPasswords(
    page,
    `limit-${Date.now()}-${Math.floor(Math.random() * 1e6)}@example.test`,
  );

  const signedUp = await browser.newContext();
  const learnerPage = await signedUp.newPage();
  const email = await signUpFreshLearner(learnerPage);
  await signedUp.clearCookies();
  const known = await elevenWrongPasswords(learnerPage, email);
  await signedUp.close();

  expect(known).toBe(unknown);
});

test("the health route answers without a session", async ({ request }) => {
  const res = await request.get("/api/health", { maxRedirects: 0 });
  expect(res.status()).toBe(200);
  expect(res.headers()["cache-control"]).toBe("no-store");
  expect(await res.json()).toEqual({ status: "ok", db: "ok", version: expect.any(String) });
});

test("pages carry the security headers and still allow the microphone", async ({ page }) => {
  const res = await page.goto("/");
  const headers = res!.headers();
  expect(headers["x-content-type-options"]).toBe("nosniff");
  expect(headers["referrer-policy"]).toBe("strict-origin-when-cross-origin");
  expect(headers["x-frame-options"]).toBe("DENY");
  expect(headers["content-security-policy"]).toBe("frame-ancestors 'none'");
  expect(headers["permissions-policy"]).toBe("microphone=(self), camera=(), geolocation=()");
  // The suite runs a production build, so HSTS is present.
  expect(headers["strict-transport-security"]).toBe("max-age=63072000; includeSubDomains");

  // Speech-recognition exercises need the microphone: the policy must not block it for our own origin.
  const policy = await page.evaluate(() => {
    // Chromium exposes the policy as `featurePolicy`; `permissionsPolicy` is the standard name.
    const doc = document as Document & {
      permissionsPolicy?: { allowsFeature(f: string): boolean };
      featurePolicy?: { allowsFeature(f: string): boolean };
    };
    const p = doc.permissionsPolicy ?? doc.featurePolicy;
    return { microphone: p?.allowsFeature("microphone"), camera: p?.allowsFeature("camera") };
  });
  expect(policy).toEqual({ microphone: true, camera: false });
});
