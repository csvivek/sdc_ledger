// Test 3: the doctor's Home page (dashboard).
import { expect, test } from "@playwright/test";
import { loginAs } from "./helpers";

test("the doctor's Home page shows the to-do list and this month's profit", async ({ page }) => {
  await loginAs(page, "Doctor (Admin)");
  await expect(page.getByRole("heading", { name: /^Needs you/ })).toBeVisible();
  await expect(page.getByRole("heading", { name: /^Profit,/ })).toBeVisible();
});

test("staff cannot open the doctor's Home page", async ({ page }) => {
  await loginAs(page, "Front desk, SDC 1");
  await page.goto("/dashboard");
  // The app sends staff back to Add expense.
  await expect(page).toHaveURL(/\/expenses/);
});
