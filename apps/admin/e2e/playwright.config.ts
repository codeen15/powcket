import { defineConfig, devices } from "@playwright/test"
import { BASE_URL } from "./support.ts"

// One server and one owner are shared, so the tests run one at a time. editing.spec.ts runs first: it creates the
// owner with the join link and saves the session the other tests start from.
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
    baseURL: BASE_URL,
    trace: "retain-on-failure",
  },
  projects: [
    { name: "join", testMatch: "editing.spec.ts" },
    { name: "admin", testIgnore: "editing.spec.ts", dependencies: ["join"] },
  ],
})
