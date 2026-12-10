// Test 1: logging in.
import { expect, test } from "@playwright/test";
import { loginAs, openFakeLogin } from "./helpers";

test("the login page shows the three fake users", async ({ page }) => {
  await openFakeLogin(page);
  await expect(page.getByRole("heading", { name: "Log in" })).toBeVisible();
  await expect(page.getByLabel("Doctor (Admin)")).toBeVisible();
  await expect(page.getByLabel("Front desk, SDC 1")).toBeVisible();
  await expect(page.getByLabel("Front desk, SDC 2")).toBeVisible();
});

test("the doctor lands on Home after logging in", async ({ page }) => {
  await loginAs(page, "Doctor (Admin)");
  await expect(page).toHaveURL(/\/dashboard/);
  await expect(page.getByRole("heading", { name: "Home" })).toBeVisible();
});

test("front desk staff land on Add expense after logging in", async ({ page }) => {
  await loginAs(page, "Front desk, SDC 1");
  await expect(page).toHaveURL(/\/expenses/);
  await expect(page.getByRole("heading", { name: "Add expense" })).toBeVisible();
});
