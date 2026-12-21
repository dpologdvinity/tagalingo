import { expect, test } from "@playwright/test";
import { signUpFreshLearner } from "./helpers";

test("a bus-stop retelling reveals its own reference and starts a fresh market retelling", async ({ page }) => {
  await signUpFreshLearner(page);
  await page.getByRole("link", { name: "Chat" }).first().click();
  await page.getByRole("link", { name: "Listen at the bus stop" }).click();
  await expect(page.getByRole("heading", { name: "Listen at the bus stop" })).toBeVisible();
  await expect(page.getByText("Where should the passenger wait?")).toBeVisible();
  await expect(page.getByText("The stop is across from the pharmacy.", { exact: false })).toBeHidden();
  await expect(page.getByText("The next bus is at one thirty.")).toBeHidden();

  const retelling = page.getByRole("textbox", { name: "Your retelling in Tagalog" });
  const compare = page.getByRole("button", { name: "Compare retellings" });
  await retelling.fill("Nasa tapat ng botika ang hintuan.");
  await compare.click();
  await expect(page.getByText("The next bus is at one thirty.")).toBeVisible();
  await expect(page.getByText("The fare to the town hall is twenty pesos.")).toBeVisible();

  await page.getByText("Transcript and translation", { exact: true }).click();
  await expect(page.getByText("The stop is across from the pharmacy.", { exact: false })).toBeVisible();

  await page.getByRole("link", { name: "Back to Chat with Tala" }).click();
  await page.getByRole("link", { name: "Listen at the market" }).click();
  await expect(retelling).toHaveValue("");
  await expect(compare).toBeDisabled();
  await expect(page.getByText("The next bus is at one thirty.")).toBeHidden();
});
