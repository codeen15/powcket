import AxeBuilder from "@axe-core/playwright"
import { expect, test, type Page } from "@playwright/test"
import { join } from "node:path"
import { ownerState } from "./support.ts"

// Reference images of each screen in each theme. They are kept for people to look at, never compared.
const SCREENSHOTS = join(import.meta.dirname, "screenshots")

async function check(page: Page, name: string, theme: string): Promise<void> {
  // Fonts are bundled; wait for them so the picture shows the real type.
  await page.evaluate(() => document.fonts.ready)
  await expect(page.locator("html")).toHaveAttribute("data-theme", theme)
  await page.screenshot({ path: join(SCREENSHOTS, `${name}-${theme}.png`) })
  const { violations } = await new AxeBuilder({ page }).analyze()
  const found = violations.map(({ id, impact, help, nodes }) => `${id} (${impact}): ${help}\n${nodes.map((node) => `  ${node.target.join(" ")}\n    ${node.failureSummary?.replaceAll("\n", "\n    ")}`).join("\n")}`)
  expect(found, `axe found problems on the ${name} screen in ${theme}`).toEqual([])
}

for (const theme of ["light", "dark"] as const) {
  test.describe(`${theme} theme`, () => {
    test.use({ colorScheme: theme })

    test("login", async ({ page }) => {
      await page.goto("/admin/login")
      await expect(page.getByRole("button", { name: "Log in" })).toBeVisible()
      await check(page, "login", theme)
    })

    test.describe("signed in", () => {
      test.use({ storageState: async ({}, use) => use(ownerState()) })

      test("list", async ({ page }) => {
        await page.goto("/admin/c/news")
        await expect(page.getByRole("row").filter({ hasText: "Spring opening hours" })).toBeVisible()
        await check(page, "list", theme)
      })

      test("editor", async ({ page }) => {
        await page.goto("/admin/c/news")
        const href = await page.getByRole("link", { name: "Spring opening hours" }).getAttribute("href")
        await page.goto(href!)
        await expect(page.getByLabel("Title")).toHaveValue("Spring opening hours")
        await expect(page.locator("[contenteditable='true']")).toBeVisible()
        await check(page, "editor", theme)
      })
    })
  })
}
