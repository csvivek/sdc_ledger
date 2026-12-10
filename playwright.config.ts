// Playwright settings for SDC Ledger.
// Beginner guide: e2e/README.md
import { defineConfig, devices } from "@playwright/test";

export default defineConfig({
  // Where the test files live.
  testDir: "./e2e",
  // Give each test up to 60 seconds (the first page load compiles the app, which is slow).
  timeout: 60_000,
  // Run tests one after another: they share one fake-data app.
  workers: 1,
  fullyParallel: false,
  // After a run, an HTML report you can open with: npx playwright show-report
  reporter: [["list"], ["html", { open: "never" }]],
  use: {
    // Every page.goto("/something") opens this address.
    baseURL: "http://localhost:3100",
    // Keep a screenshot and a step-by-step trace only when a test fails.
    screenshot: "only-on-failure",
    trace: "retain-on-failure",
  },
  // Two "projects": every test runs once on a desktop screen and once on a phone screen.
  projects: [
    { name: "desktop", use: { ...devices["Desktop Chrome"] } },
    { name: "phone", use: { ...devices["Pixel 7"] } },
  ],
  // Playwright starts the app for you (fake data only) and stops it at the end.
  webServer: {
    command: "node e2e/start-fake-app.mjs",
    url: "http://localhost:3100/login",
    // Never reuse an app that is already running: it might be connected to the live database.
    reuseExistingServer: false,
    timeout: 180_000,
  },
});
