import { execFileSync } from "node:child_process"
import { join, resolve } from "node:path"
import { expect, type Locator, type Page } from "@playwright/test"

/** What the tests share: where the server runs, and how to reach its command line. */
export const PORT = 4455
export const BASE_URL = `http://127.0.0.1:${PORT}`
export const REPO = resolve(import.meta.dirname, "../../..")
export const SCHEMA = "apps/admin/e2e/powcket.schema.ts"

/** The owner made by editing.spec.ts. The other tests start logged in as them, from the saved session. */
export const OWNER = { name: "Olive Owner", email: "olive@example.com", password: "correct horse battery staple" }

/** Set by global-setup.ts. */
export function setting(name: "POWCKET_JOIN_URL" | "POWCKET_E2E_DIR" | "POWCKET_E2E_DATABASE"): string {
  const value = process.env[name]
  if (!value) throw new Error(`${name} is not set. Run the tests with \`pnpm --filter admin e2e\`.`)
  return value
}

/** The owner's saved session. */
export function ownerState(): string {
  return join(setting("POWCKET_E2E_DIR"), "owner.json")
}

/** Runs the powcket command line against the test database and returns what it printed. */
export function powcket(...args: string[]): string {
  return execFileSync(process.execPath, ["packages/server/src/bin.ts", ...args, "--database", setting("POWCKET_E2E_DATABASE")], {
    cwd: REPO,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  }).trim()
}

/** Fills in the join form that a join link opened, and waits for the admin to open. */
export async function joinAs(page: Page, link: string, person: { name: string; email: string; password: string }): Promise<void> {
  await page.goto(link)
  await page.getByLabel("Email").fill(person.email)
  await page.getByLabel("Name").fill(person.name)
  await page.getByLabel("Password").fill(person.password)
  await page.getByRole("button", { name: "Join" }).click()
  await expect(page).not.toHaveURL(/\/join/)
}

/** Presses Tab (or Shift+Tab) until `target` has the focus. Only the keyboard moves it there. */
export async function tabTo(page: Page, target: Locator, { back = false, limit = 60 } = {}): Promise<void> {
  for (let presses = 0; presses < limit; presses++) {
    if (await target.evaluate((element) => element === document.activeElement).catch(() => false)) return
    await page.keyboard.press(back ? "Shift+Tab" : "Tab")
  }
  await expect(target).toBeFocused()
}

/** Reads a collection's drafts through the API, as a website with a token would. */
export async function readDrafts(collection: string, token: string): Promise<Array<Record<string, unknown>>> {
  const query = encodeURIComponent(JSON.stringify({ stage: "draft" }))
  const response = await fetch(`${BASE_URL}/api/content/${collection}?q=${query}`, { headers: { authorization: `Bearer ${token}` } })
  if (!response.ok) throw new Error(`Reading ${collection} failed with ${response.status}: ${await response.text()}`)
  return ((await response.json()) as { data: Array<Record<string, unknown>> }).data
}
