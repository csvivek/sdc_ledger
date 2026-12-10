import { expect, type Page } from "@playwright/test";

/**
 * Opens the login page and makes sure the app is in FAKE-DATA mode.
 * The fake-data login page says "Mock login". The live app asks for an email and
 * password instead. If we ever see the live login, the test stops right here,
 * before it can type or save anything.
 */
export async function openFakeLogin(page: Page) {
  await page.goto("/login");
  await expect(page.getByText("Mock login"), "Safety stop: the app is not in fake-data mode").toBeVisible();
}

/** Logs in as one of the made-up users, for example "Doctor (Admin)" or "Front desk, SDC 1". */
export async function loginAs(page: Page, userName: string) {
  await openFakeLogin(page);
  await page.getByLabel(userName).check();
  await page.getByRole("button", { name: "Continue" }).click();
  // Wait until we have left the login page, so the login is finished before the test goes on.
  await page.waitForURL((url) => !url.pathname.startsWith("/login"));
}
