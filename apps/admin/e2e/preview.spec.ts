import { expect, test, type Page } from "@playwright/test"
import { ownerState } from "./support.ts"
import { startWebsite, WEBSITE, type Website } from "./website.ts"

// Each test builds on the one before: the website address, the preview page and the entry stay.
test.describe.configure({ mode: "serial" })
test.use({ storageState: async ({}, use) => use(ownerState()), viewport: { width: 1400, height: 800 } })

let website: Website
let entry = ""
test.beforeAll(async () => {
  website = await startWebsite()
})
test.afterAll(() => website.stop())

const saved = (page: Page) => expect(page.getByTestId("save-state")).toHaveText("Saved")
const site = (page: Page) => page.frameLocator('iframe[title^="Preview of"]')
const heading = (page: Page) => site(page).getByRole("heading", { level: 1 })
const scroll = (page: Page) => site(page).locator("html").evaluate((html) => html.scrollTop)
const previewButton = (page: Page) => page.getByRole("button", { name: "Preview", exact: true })

/** Says in the builder which page shows a News entry. */
async function setPage(page: Page, before: string): Promise<void> {
  await page.goto("/admin/content-types?type=collections.news")
  const box = page.getByRole("textbox", { name: "Preview page" })
  await box.fill(before)
  await page.getByRole("button", { name: "Add {slug}" }).click()
  await expect(box).toHaveValue(`${before}{slug}`)
  await page.getByRole("button", { name: "Save changes" }).click()
  const dialog = page.getByRole("dialog", { name: "Save changes?" })
  await expect(dialog).toContainText('Change the preview page of "news"')
  await dialog.getByRole("button", { name: "Save changes" }).click()
  await expect(dialog).toBeHidden()
}

/** Opens the entry with its preview. */
async function openEntry(page: Page): Promise<void> {
  await page.goto(entry)
  await expect(page.getByRole("textbox", { name: "Title", exact: true })).not.toHaveValue("")
  if ((await previewButton(page).getAttribute("aria-pressed")) === "false") await previewButton(page).click()
}

test("shows a draft on the website, set up by clicking", async ({ page }) => {
  await setPage(page, "/news/")
  await page.goto("/admin/c/news/new")
  await page.getByRole("textbox", { name: "Title", exact: true }).fill("Never published")
  await saved(page)
  await previewButton(page).click()
  // Nobody has said where the website is yet.
  await page.getByRole("link", { name: "Set the website address" }).click()
  await page.getByRole("textbox", { name: "Website address" }).fill(`${WEBSITE}/`)
  await page.getByRole("button", { name: "Save" }).click()
  await expect(page.getByText(`Saved. Preview opens entries at ${WEBSITE}.`)).toBeVisible()

  // The admin was opened before the address changed, so the browser doesn't allow the frame until it's opened again.
  await page.goBack()
  await expect(page.getByText("The website address changed. Reload this page to see the preview.")).toBeVisible()
  await page.getByRole("button", { name: "Reload this page" }).click()
  await expect(heading(page)).toHaveText("Never published")
  entry = new URL(page.url()).pathname

  // Visitors don't see it.
  expect(await (await fetch(`${WEBSITE}/news/never-published`)).text()).toContain("Not found")
})

test("follows what is typed, and keeps its place", async ({ page }) => {
  await openEntry(page)
  await expect(heading(page)).toHaveText("Never published")
  await expect(page.getByText(/^Stays empty\?/)).toBeHidden()
  // Until then the slug follows the title, and a new slug is another page.
  await page.getByRole("textbox", { name: "Slug", exact: true }).fill("own-address")
  await expect(page.locator('iframe[title^="Preview of"]')).toHaveAttribute("src", /\/news\/own-address\?/)
  await expect(heading(page)).toHaveText("Never published")
  await site(page).locator("html").evaluate((html) => html.scrollTo(0, 600))
  await page.getByRole("textbox", { name: "Title", exact: true }).fill("Almost published")
  await expect(heading(page)).toHaveText("Almost published")
  await expect.poll(() => scroll(page)).toBe(600)
  // More than once, because the page has a new key now.
  await page.getByRole("textbox", { name: "Title", exact: true }).fill("Nearly published")
  await expect(heading(page)).toHaveText("Nearly published")
  await expect.poll(() => scroll(page)).toBe(600)
})

test("catches up with quick changes", async ({ page }) => {
  await openEntry(page)
  await expect(heading(page)).toHaveText("Nearly published")
  for (const title of ["One", "Two", "Three", "Four"]) {
    await page.getByRole("textbox", { name: "Title", exact: true }).fill(title)
    await page.waitForTimeout(850) // long enough to be saved, and about as long as the page takes
  }
  await expect(heading(page)).toHaveText("Four")
})

test("goes along with a new slug", async ({ page }) => {
  await openEntry(page)
  await page.getByRole("textbox", { name: "Slug", exact: true }).fill("another-address")
  await expect(page.locator('iframe[title^="Preview of"]')).toHaveAttribute("src", /\/news\/another-address\?powcket-preview=/)
  await expect(heading(page)).toHaveText("Four")
})

test("the preview fits in the panel, so the page itself doesn't scroll", async ({ page }) => {
  await openEntry(page)
  await expect(heading(page)).toHaveText("Four")
  const { room, gaps } = await page.evaluate(() => {
    const panel = document.querySelector("main")!.getBoundingClientRect()
    const frame = document.querySelector("iframe")!.getBoundingClientRect()
    return { room: innerHeight - document.documentElement.scrollHeight, gaps: [panel.right - frame.right, panel.bottom - frame.bottom, frame.top - panel.top] }
  })
  expect(room).toBeGreaterThanOrEqual(0)
  // The panel's border is 1 pixel and stays visible.
  expect(gaps[0]).toBeCloseTo(1, 0)
  expect(gaps[1], JSON.stringify(gaps)).toBeGreaterThanOrEqual(1)
  expect(gaps[1]).toBeLessThan(8)
})

test("phone width, a new tab, and closing", async ({ page }) => {
  await openEntry(page)
  await expect(heading(page)).toHaveText("Four")
  await page.getByText("Phone", { exact: true }).click()
  expect(await site(page).locator("html").evaluate(() => window.innerWidth)).toBe(390)
  const [tab] = await Promise.all([page.waitForEvent("popup"), page.getByRole("link", { name: "Open in a new tab" }).click()])
  await expect(tab.getByRole("heading", { level: 1 })).toHaveText("Four")
  expect(await tab.evaluate(() => window.opener)).toBeNull()
  await tab.close()
  await page.getByRole("button", { name: "Close preview" }).click()
  await expect(page.getByRole("complementary", { name: "Details" })).toBeVisible()
})

test("in a narrow window it opens a tab, with what was just typed", async ({ page }) => {
  await page.setViewportSize({ width: 1000, height: 800 })
  await page.goto(entry)
  await page.getByRole("textbox", { name: "Title", exact: true }).fill("From a narrow window")
  const [tab] = await Promise.all([page.waitForEvent("popup"), previewButton(page).click()])
  await expect(tab.getByRole("heading", { level: 1 })).toHaveText("From a narrow window")
})

test("a page drawn in the browser gets the new content without loading again", async ({ page }) => {
  await setPage(page, "/static?slug=")
  await openEntry(page)
  await expect(heading(page)).toHaveText("From a narrow window")
  await site(page).locator("html").evaluate(() => Object.assign(window, { sameWindow: true }))
  await page.getByRole("textbox", { name: "Title", exact: true }).fill("Drawn in the browser")
  await expect(heading(page)).toHaveText("Drawn in the browser")
  expect(await site(page).locator("html").evaluate(() => "sameWindow" in window)).toBe(true)
})

test("a page that doesn't listen is loaded again", async ({ page }) => {
  await setPage(page, "/plain/")
  await openEntry(page)
  await expect(heading(page)).toHaveText("Drawn in the browser")
  await expect(page.getByText(/^Stays empty\?/)).toBeVisible()
  const pages = await page.evaluate(() => history.length)
  await page.getByRole("textbox", { name: "Title", exact: true }).fill("Loaded again")
  await expect(heading(page)).toHaveText("Loaded again")
  expect(await page.evaluate(() => history.length)).toBe(pages) // Back still leaves the entry
})

test("the website can't move the admin to another page", async ({ page }) => {
  await setPage(page, "/escape/")
  await openEntry(page)
  await expect(heading(page)).toHaveText("Still here")
  await page.waitForTimeout(300)
  expect(new URL(page.url()).pathname).toBe(entry)
  await expect(page.getByRole("textbox", { name: "Title", exact: true })).toHaveValue("Loaded again")
})
