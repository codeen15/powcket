import { expect, test, type Page } from "@playwright/test"
import { ownerState } from "./support.ts"
import { startWebsite, WEBSITE, type Website } from "./website.ts"

test.describe.configure({ mode: "serial" })
test.use({ storageState: async ({}, use) => use(ownerState()) })

let website: Website
test.beforeAll(async () => {
  website = await startWebsite()
})
test.afterAll(() => website.stop())

const webhook = (page: Page) => page.getByRole("listitem", { name: "Website" })

async function makeEntry(page: Page, title: string): Promise<void> {
  await page.goto("/admin/c/authors/new")
  await page.getByLabel("Name").fill(title)
  await expect(page.getByTestId("save-state")).toHaveText("Saved")
}
async function publish(page: Page, titles: string[]): Promise<void> {
  await page.goto("/admin/c/authors")
  for (const title of titles) await page.getByRole("checkbox", { name: `Select ${title}` }).check()
  await page.getByRole("button", { name: "Publish", exact: true }).click()
  await expect(page.getByText(new RegExp(`Published ${titles.length} `))).toBeVisible()
}

test("adds a webhook and sends a test", async ({ page }) => {
  await page.goto("/admin/settings/webhooks")
  await page.getByRole("button", { name: "Add webhook" }).click()
  await page.getByRole("textbox", { name: "Name" }).fill("Website")
  await page.getByRole("textbox", { name: "Address" }).fill(`${WEBSITE}/hook`)
  await page.getByRole("button", { name: "Add", exact: true }).click()
  const secret = await page.getByRole("textbox", { name: "Secret" }).inputValue()
  await page.getByRole("button", { name: "Done" }).click()

  // The website doesn't have the secret yet, so it refuses.
  await webhook(page).getByRole("button", { name: "Send test" }).click()
  await expect(webhook(page).getByText("The test failed: it answered 401.")).toBeVisible()
  website.secret = secret
  await webhook(page).getByRole("button", { name: "Send test" }).click()
  await expect(webhook(page).getByText("The test arrived.")).toBeVisible()
  expect(website.received).toMatchObject([[{ event: "test" }]])
})

test("publishing several entries at once is one request", async ({ page }) => {
  const names = ["Hook one", "Hook two", "Hook three"]
  for (const name of names) await makeEntry(page, name)
  website.received.length = 0
  await publish(page, names)
  await expect.poll(() => website.received.length).toBe(1)
  expect(website.received[0]).toMatchObject(names.map(() => ({ event: "entry.published", kind: "collection", type: "authors" })))
  await page.waitForTimeout(2500)
  expect(website.received).toHaveLength(1)
})

test("what happens while the website is down arrives later", async ({ page }) => {
  await makeEntry(page, "While down")
  await website.stop()
  website.received.length = 0
  await publish(page, ["While down"])
  await page.goto("/admin/settings/webhooks")
  await expect(webhook(page).getByText(/^Failing since .*: it couldn't be reached\. 1 event is waiting\./)).toBeVisible({ timeout: 20_000 })
  await website.start()
  await webhook(page).getByRole("button", { name: "Try now" }).click()
  await expect(webhook(page).getByText(/^Working\. Last sent /)).toBeVisible()
  expect(website.received).toMatchObject([[{ event: "entry.published", type: "authors" }]])
})
