// Test 2: adding an expense, the way front desk staff do it on a phone.
import { expect, test } from "@playwright/test";
import { loginAs } from "./helpers";

test("front desk can add a petty cash expense for flowers", async ({ page }) => {
  await loginAs(page, "Front desk, SDC 1");

  // Fill in the form, like a person would.
  await page.getByLabel("Amount").fill("123");
  // "form" limits the search to the Add expense form (the word Flowers also appears elsewhere).
  const form = page.locator("form.expense-form");
  await form.getByText("Flowers", { exact: true }).click();
  await form.getByText("SDC 1", { exact: true }).click();
  await form.getByText("Petty cash", { exact: true }).click();
  await page.getByRole("button", { name: /^Save/ }).click();

  // The app confirms the save, and empties the amount box for the next bill.
  await expect(page.getByText("✓ Saved ₹123 for Flowers")).toBeVisible();
  await expect(page.getByLabel("Amount")).toHaveValue("");
});

test("the form will not save without an amount", async ({ page }) => {
  await loginAs(page, "Front desk, SDC 1");
  await page.locator("form.expense-form").getByText("Flowers", { exact: true }).click();
  await page.getByRole("button", { name: /^Save/ }).click();

  // The browser blocks the save, so no "Saved" message appears.
  await expect(page.getByText(/✓ Saved/)).toHaveCount(0);
});
