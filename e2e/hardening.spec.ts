/**
 * Launch hardening: log-in rate limiting, the health route and security response headers.
 * Limits are fully on here (the suite runs `next start` in production mode); the test claims its
 * own client address so it never uses up another test's allowance.
 */
import { expect, test } from "@playwright/test";
import { claimFreshClientIp } from "./helpers";

test("eleven wrong passwords for one email trip the log-in limit", async ({ page }) => {
  await claimFreshClientIp(page);
  const email = `limit-${Date.now()}-${Math.floor(Math.random() * 1e6)}@example.test`;
  await page.goto("/login");
  const genericError = page.getByText("That email and password don't match an account.");
  /** Submit one wrong password and wait for the server action to answer, so no attempt is dropped. */
  const attempt = async (n: number) => {
    await page.getByLabel("Email").fill(email);
    await page.getByLabel("Password").fill(`wrong-password-${n}`);
    const answered = page.waitForResponse((r) => r.request().method() === "POST" && r.url().endsWith("/login"));
    await page.getByRole("button", { name: "Log in" }).click();
    await answered;
  };
  for (let n = 1; n <= 10; n++) await attempt(n);
  await expect(genericError).toBeVisible();
  await attempt(11);
  await expect(page.getByRole("alert").filter({ hasText: "Too many attempts" })).toHaveText(
    /^Too many attempts\. Try again in \d+ minutes?\.$/,
  );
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
