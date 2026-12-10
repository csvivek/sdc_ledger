# Testing SDC Ledger with Playwright (beginner guide)

## What is this?
Playwright is a free tool that opens a real browser and clicks through the app by itself, then tells you if each step worked. Our tests live in this `e2e` folder (e2e = "end to end", meaning the whole app as a person uses it).

## Is it safe? Yes.
`npm run e2e` always starts its own copy of the app on your computer in **fake-data mode** (made-up clinic data, no Supabase, no live database). Even if your computer holds the real keys, they are blanked out for the test copy. The tests also stop immediately if the login page is not the fake "Mock login" page.

## One-time setup (Mac or Windows)
1. Install Node.js (the "LTS" version) from https://nodejs.org. Check it with `node -v` in Terminal (Mac) or PowerShell (Windows).
2. Get the code and go into its folder: `git clone https://github.com/csvivek/sdc_ledger.git`, then `cd sdc_ledger`.
3. Switch to the branch with the tests: `git checkout claude/project-thread-4fpopz`
4. Install the app's parts: `npm install`
5. Download the test browsers (Playwright's own Chrome): `npx playwright install chromium`

## Run the tests
- `npm run e2e` runs everything in the background (about 1 minute the first time). You see a list of ✓ passed or ✘ failed.
- `npm run e2e:ui` opens Playwright's visual window: click a test, press play, and watch every step with screenshots. **Best way to learn.**
- `npm run e2e:report` opens the report of the last run.
- `npx playwright test --headed --project=phone` shows the real browser window on a phone-sized screen.

## What each test file checks
- `01-login.spec.ts`: login page, doctor lands on Home, staff land on Add expense.
- `02-add-expense.spec.ts`: add an expense, and the form refuses a missing amount.
- `03-dashboard.spec.ts`: Home page content, and staff cannot open it.

Every test runs twice: once on a desktop screen, once on a phone screen (see `playwright.config.ts`).

## The four words you need
- `page.goto("/login")` opens a page.
- `page.getByText("Flowers").click()` or `.fill("123")` does what a person would do.
- `expect(...).toBeVisible()` is the check. If it is false the test fails.
- `test("name", async ({ page }) => { ... })` wraps one test.
