import { expect, test, type Locator, type Page } from "@playwright/test"
import { BASE_URL, ownerState, powcket } from "./support.ts"

test.describe.configure({ mode: "serial" })
test.use({ storageState: async ({}, use) => use(ownerState()) })

let token = ""
test.beforeAll(() => {
  token = powcket("token", "create", "releases website", "--scope", "read")
})

/** The names on the live site, as a website reads them. */
async function live(): Promise<unknown[]> {
  const response = await fetch(`${BASE_URL}/api/content/authors`, { headers: { authorization: `Bearer ${token}` } })
  if (!response.ok) throw new Error(`Reading authors failed with ${response.status}: ${await response.text()}`)
  return ((await response.json()) as { data: { name: string }[] }).data.map(({ name }) => name)
}

async function makeAuthor(page: Page, name: string): Promise<void> {
  await page.goto("/admin/c/authors/new")
  await page.getByLabel("Name").fill(name)
  await expect(page.getByTestId("save-state")).toHaveText("Saved")
  await expect(page).not.toHaveURL(/\/new$/)
}

/** Fills in the dialog that asks for a release. With none to choose from, it asks for a name at once. */
async function pickNewRelease(dialog: Locator, release: string): Promise<void> {
  const choice = dialog.getByRole("combobox", { name: "Release" })
  await expect(dialog.getByRole("button", { name: "Add" })).toBeEnabled()
  if (await choice.isVisible()) await choice.selectOption({ label: "New release…" })
  await dialog.getByRole("textbox", { name: "Name" }).fill(release)
  await dialog.getByRole("button", { name: "Add" }).click()
}

/** Adds the entry that is open in the editor to a new release, and opens that. */
async function addToNewRelease(page: Page, release: string): Promise<void> {
  await page.getByRole("complementary", { name: "Details" }).getByRole("button", { name: "Add to release…" }).click()
  await pickNewRelease(page.getByRole("dialog"), release)
  await expect(page.getByRole("region", { name: "Release" })).toContainText(`In ${release}.`)
}
const openRelease = async (page: Page, release: string) => {
  await page.getByRole("link", { name: "Open release" }).click()
  await expect(page.getByRole("heading", { name: release, level: 1 })).toBeVisible()
}
const status = (page: Page, word: string) => page.getByRole("navigation", { name: "Breadcrumb" }).locator("..").getByText(word, { exact: true })

test("a release publishes the latest draft of its entries", async ({ page }) => {
  await makeAuthor(page, "Rosa")
  await addToNewRelease(page, "Spring launch")
  // It goes out with what is edited after it was added.
  await page.getByLabel("Name").fill("Rosa Spring")
  await expect(page.getByTestId("save-state")).toHaveText("Saved")
  await openRelease(page, "Spring launch")
  await expect(page.getByRole("row").filter({ hasText: "Rosa Spring" })).toContainText("Changed since added")
  expect(await live()).not.toContain("Rosa Spring")

  await page.getByRole("button", { name: "Publish now" }).click()
  await page.getByRole("dialog", { name: "Publish 1 change now?" }).getByRole("button", { name: "Publish" }).click()
  await expect(status(page, "Published")).toBeVisible()
  await expect(page.getByText(/^Published by Olive Owner on /)).toBeVisible()
  expect(await live()).toContain("Rosa Spring")
})

test("entries from a list go out together at a set time", async ({ page }) => {
  test.setTimeout(180_000)
  await makeAuthor(page, "Timed one")
  await makeAuthor(page, "Timed two")
  await page.goto("/admin/c/authors")
  for (const name of ["Timed one", "Timed two"]) await page.getByRole("checkbox", { name: `Select ${name}` }).check()
  await page.getByRole("button", { name: "Add to release…" }).click()
  await pickNewRelease(page.getByRole("dialog", { name: "Add 2 entries to a release" }), "On the minute")
  await expect(page.getByText("Added 2 entries to On the minute.")).toBeVisible()

  await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Releases" }).click()
  await page.getByRole("link", { name: "On the minute" }).click()
  await page.getByRole("button", { name: "Schedule…" }).click()
  // The field has no seconds, so this is 15 to 75 seconds ahead.
  const at = await page.evaluate(() => {
    const time = new Date(Date.now() + 75_000)
    const two = (n: number) => String(n).padStart(2, "0")
    return { date: `${time.getFullYear()}-${two(time.getMonth() + 1)}-${two(time.getDate())}`, time: `${two(time.getHours())}:${two(time.getMinutes())}` }
  })
  await page.getByLabel("Date").fill(at.date)
  await page.getByLabel("Time", { exact: true }).fill(at.time)
  await page.getByRole("dialog").getByRole("button", { name: "Schedule" }).click()
  await expect(status(page, "Scheduled")).toBeVisible()
  expect(await live()).not.toContain("Timed one")

  // Nobody touches it: the page asks again by itself.
  await expect(status(page, "Published")).toBeVisible({ timeout: 120_000 })
  await expect(page.getByText(/^Scheduled by Olive Owner, and published on /)).toBeVisible()
  expect(await live()).toEqual(expect.arrayContaining(["Timed one", "Timed two"]))
})

test("nothing goes out when one entry can't, and the release says what to fix", async ({ page }) => {
  await makeAuthor(page, "Fine")
  await addToNewRelease(page, "Broken")
  await makeAuthor(page, "Nameless")
  const nameless = page.url()
  await page.getByRole("complementary", { name: "Details" }).getByRole("button", { name: "Add to release…" }).click()
  await page.getByRole("dialog").getByRole("combobox", { name: "Release" }).selectOption({ label: "Broken" })
  await page.getByRole("dialog").getByRole("button", { name: "Add" }).click()
  await expect(page.getByRole("region", { name: "Release" })).toContainText("In Broken.")
  await page.getByLabel("Name").fill("")
  await expect(page.getByTestId("save-state")).toHaveText("Saved")
  await openRelease(page, "Broken")

  await page.getByRole("button", { name: "Publish now" }).click()
  await page.getByRole("dialog").getByRole("button", { name: "Publish" }).click()
  await expect(status(page, "Failed")).toBeVisible()
  await expect(page.getByRole("alert")).toContainText("Nothing was published.")
  await expect(page.getByRole("alert")).toContainText("Name needs a value")
  await expect(page.getByRole("link", { name: "Releases 1 failed" })).toBeVisible()
  expect(await live()).not.toContain("Fine")

  // Fixed, it goes out.
  await page.goto(nameless)
  await page.getByLabel("Name").fill("Named")
  await expect(page.getByTestId("save-state")).toHaveText("Saved")
  await openRelease(page, "Broken")
  await page.getByRole("button", { name: "Publish now" }).click()
  await page.getByRole("dialog").getByRole("button", { name: "Publish" }).click()
  await expect(status(page, "Published")).toBeVisible()
  await expect(page.getByRole("link", { name: "Releases", exact: true })).toHaveCount(2) // the sidebar and the breadcrumb
  expect(await live()).toEqual(expect.arrayContaining(["Fine", "Named"]))
})
