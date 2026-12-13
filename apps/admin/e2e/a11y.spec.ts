import AxeBuilder from "@axe-core/playwright"
import { expect, test, type Page } from "@playwright/test"
import { dirname, join } from "node:path"
import { BASE_URL, joinAs, OWNER, ownerState, powcket, startProduction, type Production } from "./support.ts"

// Reference images of some screens in each theme. They are kept for people to look at, never compared.
const SCREENSHOTS = join(import.meta.dirname, "screenshots")

/** Runs axe on the page, and saves a picture of it first unless `screenshot` is false. */
async function check(page: Page, name: string, theme: string, { screenshot = true } = {}): Promise<void> {
  // Fonts are bundled; wait for them so the picture shows the real type.
  await page.evaluate(() => document.fonts.ready)
  await expect(page.locator("html")).toHaveAttribute("data-theme", theme)
  if (screenshot) await page.screenshot({ path: join(SCREENSHOTS, `${name}-${theme}.png`) })
  const { violations } = await new AxeBuilder({ page }).analyze()
  const found = violations.map(({ id, impact, help, nodes }) => `${id} (${impact}): ${help}\n${nodes.map((node) => `  ${node.target.join(" ")}\n    ${node.failureSummary?.replaceAll("\n", "\n    ")}`).join("\n")}`)
  expect(found, `axe found problems on the ${name} screen in ${theme}`).toEqual([])
}

const TEAMMATE = { name: "Tess Teammate", email: "tess@example.com", password: "a teammate's passphrase" }

// The settings screens have someone besides the owner, an open invite and a token, so their controls are checked too.
test.beforeAll(async () => {
  const code = /code=(\S+)/.exec(powcket("invite", "--role", "editor", "--url", BASE_URL))?.[1]
  const joined = await fetch(`${BASE_URL}/api/auth/join`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ code, ...TEAMMATE }),
  })
  // After a failed test the file runs again, and they are already there.
  if (!joined.ok && joined.status !== 409) throw new Error(`Joining failed with ${joined.status}: ${await joined.text()}`)
  powcket("invite", "--role", "editor", "--url", BASE_URL)
  powcket("token", "create", "a11y website", "--scope", "read")
})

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

      test("builder", async ({ page }) => {
        await page.goto("/admin/content-types?type=collections.news&field=category")
        const settings = page.getByRole("complementary", { name: "Field settings" })
        await expect(settings.getByRole("heading", { name: "Category" })).toBeVisible()
        await expect(settings.getByRole("textbox", { name: "Label" })).toBeEnabled()
        await check(page, "builder", theme)
      })

      test("save dialog", async ({ page }) => {
        // The change is never saved: the page closes with it still in the working copy
        await page.goto("/admin/content-types?type=collections.authors")
        await page.getByRole("button", { name: "Add field" }).click()
        await page.getByRole("menu", { name: "Field types" }).getByRole("menuitem", { name: "Text", exact: true }).click()
        const naming = page.getByRole("group", { name: "New text field" })
        await naming.getByRole("textbox", { name: "Label" }).fill("Website")
        await naming.getByRole("button", { name: "Add" }).click()
        await page.getByRole("button", { name: "Save changes" }).click()
        await expect(page.getByRole("dialog", { name: "Save changes?" })).toContainText('Add field "website" to "authors"')
        await check(page, "save-dialog", theme, { screenshot: false })
      })

      for (const [screen, heading] of [
        ["account", "Your account"],
        ["team", "Team"],
        ["invites", "Invites"],
        ["tokens", "Tokens"],
      ] as const) {
        test(`${screen} settings`, async ({ page }) => {
          await page.goto(`/admin/settings/${screen}`)
          await expect(page.getByRole("heading", { name: heading, level: 2 })).toBeVisible()
          if (screen === "team") await expect(page.getByRole("combobox", { name: `Role for ${TEAMMATE.name}` })).toBeVisible()
          if (screen === "invites") await expect(page.getByRole("button", { name: /^Revoke/ }).first()).toBeVisible()
          if (screen === "tokens") await expect(page.getByRole("cell", { name: "a11y website", exact: true }).first()).toBeVisible()
          await check(page, `settings-${screen}`, theme, { screenshot: screen === "team" })
        })
      }
    })
  })
}

// The locked builder is only in production, so it has a server of its own.
test.describe("in production", () => {
  let production: Production | undefined
  let state = ""

  test.beforeAll(async ({ browser }) => {
    production = await startProduction()
    const context = await browser.newContext({ baseURL: production.url })
    await joinAs(await context.newPage(), production.joinUrl, OWNER)
    state = join(dirname(production.database), "owner.json")
    await context.storageState({ path: state })
    await context.close()
  })
  test.afterAll(async () => {
    await production?.stop()
  })

  for (const theme of ["light", "dark"] as const) {
    test(`locked builder in the ${theme} theme`, async ({ browser }) => {
      const context = await browser.newContext({ baseURL: production!.url, storageState: state, colorScheme: theme })
      try {
        const page = await context.newPage()
        await page.goto("/admin/content-types")
        await expect(page.getByRole("button", { name: "Unlock editing" })).toBeVisible()
        await expect(page.getByRole("textbox", { name: "Label" })).toBeDisabled()
        await check(page, "builder-locked", theme, { screenshot: false })
      } finally {
        await context.close()
      }
    })
  }
})
