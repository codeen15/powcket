import { defineConfig, devices } from "@playwright/test"
import { CMS } from "./global-setup.ts"

// The tests tell one story on one powcket and one website, so they run in order, one at a time.
export default defineConfig({
  testDir: ".",
  globalSetup: "./global-setup.ts",
  outputDir: "test-results",
  workers: 1,
  fullyParallel: false,
  forbidOnly: !!process.env.CI,
  retries: 0,
  timeout: 60_000,
  expect: { timeout: 10_000 },
  reporter: process.env.CI ? [["list"], ["html", { open: "never", outputFolder: "playwright-report" }]] : "list",
  use: {
    ...devices["Desktop Chrome"],
    baseURL: CMS,
    trace: "retain-on-failure",
  },
})
