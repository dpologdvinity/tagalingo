/**
 * Account emails end to end, with the server's test outbox standing in for an inbox: forgot password → the emailed
 * link → a new password → log in with it (and not the old one), and sign-up → the verify banner → the emailed link
 * → confirmed. Also checks that the forgot-password answer is the same for an unknown address and that the token
 * pages send `Referrer-Policy: no-referrer`.
 */
import { expect, test } from "@playwright/test";
import { clearIpBuckets, emailedLink, query, signOut, signUpFreshLearner } from "./helpers";

const OLD_PASSWORD = "correct-horse-battery";
const NEW_PASSWORD = "a-brand-new-passphrase";

test.describe("account email", () => {
  test("forgot password, reset from the emailed link, then log in with the new password", async ({ page }) => {
    const email = await signUpFreshLearner(page);
    await signOut(page);
    await clearIpBuckets();

    await page.goto("/login");
    await page.getByRole("link", { name: "Forgot your password?" }).click();
    await page.waitForURL("**/forgot-password");
    await page.getByLabel("Email").fill(email);
    await page.getByRole("button", { name: "Send me a link" }).click();
    await expect(page.getByRole("status")).toContainText("If an account uses that address, we’ve sent it a link");

    const link = await emailedLink(email, "/reset-password");
    const response = await page.goto(link);
    expect(response?.headers()["referrer-policy"]).toBe("no-referrer");
    // The token leaves the address bar and history; a hidden username lets password managers pair the new password.
    await expect(page).toHaveURL(/\/reset-password$/);
    await expect(page.locator('input[autocomplete="username"]')).toHaveValue(email);
    await page.getByLabel("New password").fill(NEW_PASSWORD);
    await page.getByRole("button", { name: "Set new password" }).click();
    await page.waitForURL("**/login?reset=1");
    await expect(page.getByRole("status")).toHaveText("Your password is changed. Log in with the new one.");

    await page.getByLabel("Email").fill(email);
    await page.getByLabel("Password").fill(OLD_PASSWORD);
    await page.getByRole("button", { name: "Log in" }).click();
    await expect(page.getByText("That email and password don't match an account.")).toBeVisible();
    await page.getByLabel("Password").fill(NEW_PASSWORD);
    await page.getByRole("button", { name: "Log in" }).click();
    await page.waitForURL("**/learn");

    // The link worked once.
    await page.goto(link);
    await expect(page.getByText("This link has expired or was already used.")).toBeVisible();
  });

  test("an unknown address gets the same answer", async ({ page }) => {
    await clearIpBuckets();
    await page.goto("/forgot-password");
    await page.getByLabel("Email").fill(`nobody-${Date.now()}@example.test`);
    await page.getByRole("button", { name: "Send me a link" }).click();
    await expect(page.getByRole("status")).toContainText("If an account uses that address, we’ve sent it a link");
  });

  test("sign up, see the banner, confirm the address from the emailed link", async ({ page }) => {
    const email = await signUpFreshLearner(page);
    const banner = page.getByRole("region", { name: "Confirm your email" });
    await expect(banner).toContainText(email);

    const link = await emailedLink(email, "/verify-email");
    const response = await page.goto(link);
    expect(response?.headers()["referrer-policy"]).toBe("no-referrer");
    await expect(page.getByText(`Confirm that ${email} is your address.`)).toBeVisible();
    await expect(page).toHaveURL(/\/verify-email$/);
    await page.getByRole("button", { name: "Confirm my email" }).click();
    await expect(page.getByRole("status")).toContainText("Your email is confirmed.");
    const [row] = await query<{ emailVerified: Date | null }>(`select "emailVerified" from "User" where email = $1`, [
      email,
    ]);
    expect(row?.emailVerified).not.toBeNull();

    await page.getByRole("link", { name: "Back to learning" }).click();
    await page.waitForURL("**/learn");
    await expect(page.getByRole("region", { name: "Confirm your email" })).toHaveCount(0);
  });

  test("the banner resends the link and can be dismissed", async ({ page }) => {
    const email = await signUpFreshLearner(page);
    const banner = page.getByRole("region", { name: "Confirm your email" });
    await banner.getByRole("button", { name: "Resend email" }).click();
    await expect(banner.getByRole("status")).toHaveText(`We sent a new link to ${email}. It works for 24 hours.`);
    await banner.getByRole("button", { name: "Dismiss" }).click();
    await expect(banner).toHaveCount(0);
    await page.reload();
    await page.waitForLoadState("load");
    await expect(page.getByRole("region", { name: "Confirm your email" })).toHaveCount(0);
  });
});
