import { expect, test, type Page } from "@playwright/test"
import { ownerState } from "./support.ts"

test.use({ storageState: async ({}, use) => use(ownerState()) })

const nav = (page: Page) => page.getByRole("navigation", { name: "Main" })
const account = (page: Page) => page.getByRole("button", { name: /Olive Owner/ })

/** Opens a page, and makes what is beside the left menu far longer than the window. */
async function openLongPage(page: Page, height: number): Promise<void> {
  await page.setViewportSize({ width: 1280, height })
  await page.goto("/admin/c/news")
  await expect(account(page)).toBeVisible()
  await page.addStyleTag({ content: "main { min-height: 3000px }" })
}

test("the left menu stays in view while a long page scrolls", async ({ page }) => {
  await openLongPage(page, 720)
  const inView = async () => {
    await expect(nav(page).getByRole("link", { name: "News", exact: true })).toBeInViewport({ ratio: 1 })
    await expect(nav(page).getByRole("link", { name: "Media" })).toBeInViewport({ ratio: 1 })
    await expect(account(page)).toBeInViewport({ ratio: 1 })
  }
  await inView()
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight))
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(2000)
  await inView()

  await account(page).click()
  await expect(page.getByRole("button", { name: "Log out" })).toBeInViewport({ ratio: 1 })
})

test("a menu longer than the window scrolls its types, and keeps Media and the account in view", async ({ page }) => {
  await openLongPage(page, 360)
  const types = nav(page).getByRole("link", { name: /./ })
  const last = types.nth((await types.count()) - 5) // the four below it are Media to Settings
  await expect(last).not.toBeInViewport()
  await expect(nav(page).getByRole("link", { name: "Media" })).toBeInViewport({ ratio: 1 })
  await expect(account(page)).toBeInViewport({ ratio: 1 })

  await last.focus()
  await expect(last).toBeInViewport({ ratio: 1 })
  await expect(account(page)).toBeInViewport({ ratio: 1 })
  expect(await page.evaluate(() => window.scrollY)).toBe(0)
})

test("everything in the left menu can be reached in a very short window", async ({ page }) => {
  await openLongPage(page, 240)
  for (const target of [account(page), nav(page).getByRole("link", { name: "Media" }), nav(page).getByRole("link", { name: "News", exact: true })]) {
    await target.focus()
    await expect(target).toBeInViewport({ ratio: 1 })
    // Nothing else lies over it
    await target.click({ trial: true })
  }
})
