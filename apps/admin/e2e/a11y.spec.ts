import AxeBuilder from "@axe-core/playwright"
import { expect, test, type Page } from "@playwright/test"
import { dirname, join } from "node:path"
import { BASE_URL, clearLibrary, filesIn, joinAs, OWNER, ownerState, picture, powcket, startProduction, uploadFile, type Production } from "./support.ts"
import { startWebsite, WEBSITE } from "./website.ts"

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

      test("api", async ({ page }) => {
        const call = async (method: string, path: string, data?: unknown) => {
          const response = await page.request.fetch(path, { method, data, headers: { origin: BASE_URL, "content-type": "application/json" } })
          expect(response.ok(), `${method} ${path}: ${await response.text()}`).toBe(true)
          return ((await response.json()) as { data: { id: string } }).data
        }
        const { id } = await call("POST", "/api/content/pages", {
          title: "About us",
          body: [{ type: "hero", heading: "Since 1976" }, { type: "latestNews", count: 3 }],
        })
        try {
          await page.goto(`/admin/c/pages/${id}`)
          await page.getByRole("button", { name: "API response" }).click()
          await expect(page.getByText("This entry isn't published, so websites get nothing.")).toBeVisible()
          await page.getByRole("button", { name: "Show the draft" }).click()
          await page.getByRole("switch", { name: "Include files and linked entries" }).click()
          const body = page.getByRole("group", { name: "Response body" })
          await expect(body).toContainText("Since 1976")
          // Every key the server really sends is explained, and nothing else is
          const { data } = JSON.parse((await body.textContent())!) as { data: Record<string, unknown>[] }
          const names = await page.getByRole("table", { name: "Fields" }).getByRole("rowheader").allTextContents()
          expect(names.sort()).toEqual(Object.keys(data[0]!).sort())
          await check(page, "api", theme)
        } finally {
          await call("DELETE", `/api/content/pages/${id}`)
        }
      })

      test("preview", async ({ page }) => {
        const website = await startWebsite()
        const setAddress = (url: string | null) => page.request.put("/api/settings/preview", { data: { url }, headers: { origin: BASE_URL } })
        try {
          await setAddress(WEBSITE)
          await page.setViewportSize({ width: 1400, height: 800 })
          await page.goto("/admin/c/news")
          await page.getByRole("link", { name: "Spring opening hours" }).click()
          await page.getByRole("button", { name: "Preview", exact: true }).click()
          await expect(page.frameLocator("iframe").getByRole("heading", { name: "Spring opening hours" })).toBeVisible()
          await check(page, "preview", theme)
          await setAddress(null)
          await page.getByRole("button", { name: "Reload preview" }).click()
          await expect(page.getByRole("link", { name: "Set the website address" })).toBeVisible()
          await check(page, "preview-problem", theme, { screenshot: false })
        } finally {
          await setAddress(null)
          await website.stop()
        }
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

      test("media library and media field", async ({ page }) => {
        const token = powcket("token", "create", `a11y media ${theme}`, "--scope", "write")
        await clearLibrary(token)
        await page.goto("/admin/media")
        await expect(page.getByText("No files yet")).toBeVisible()
        await check(page, "media-empty", theme, { screenshot: false })

        for (const [n, name] of ["storefront.png", "team photo.png", "spring flowers.png", "opening hours.png", "a very long name that does not fit under its picture.png"].entries())
          await uploadFile(name, picture(300 + n * 40, 260, n * 50), token)
        await uploadFile("menu.pdf", Buffer.from("%PDF-1.7 not a real one"), token)
        const photo = await uploadFile("IMG_2041.heic", Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from("ftypheic\0\0\0\0mif1heic")]), token)
        await page.goto("/admin/media")
        await expect(filesIn(page)).toHaveCount(7)
        await page.getByRole("option", { name: "team photo.png" }).click()
        await expect(page.getByRole("textbox", { name: "Alt text" })).toBeVisible()
        await check(page, "media", theme)
        await page.goto(`/admin/media?file=${photo.id}`)
        await expect(page.getByText("Most browsers can't show this image.")).toBeVisible()
        await check(page, "media-heic", theme, { screenshot: false })

        // The entry is never made: only the first change would.
        await page.goto("/admin/c/news/new")
        await page.getByRole("button", { name: "Choose a file" }).click()
        await expect(filesIn(page.getByRole("dialog", { name: "Choose a file" }))).toHaveCount(7)
        await check(page, "media-picker", theme)
        await page.getByRole("option", { name: "storefront.png" }).click()
        await expect(page.getByRole("group", { name: "Cover" }).getByText("storefront.png")).toBeVisible()
        await page.getByRole("group", { name: "Cover" }).scrollIntoViewIfNeeded()
        await check(page, "media-field", theme)
        await page.getByRole("button", { name: "Delete entry" }).click()
        await page.getByRole("dialog").getByRole("button", { name: "Delete" }).click()
        await expect(page).toHaveURL(/\/c\/news$/)
        await clearLibrary(token)
      })

      test("releases", async ({ page }) => {
        const call = async (method: string, path: string, data?: unknown) => {
          const response = await page.request.fetch(path, { method, data, headers: { origin: BASE_URL, "content-type": "application/json" } })
          expect(response.ok(), `${method} ${path}: ${await response.text()}`).toBe(true)
          return ((await response.json()) as { data: { id: string } }).data
        }
        const add = async (release: { id: string }, type: string, values: Record<string, unknown>) => {
          const { id } = await call("POST", `/api/content/${type}`, values)
          made.push(`/api/content/${type}/${id}`)
          await call("PUT", `/api/releases/${release.id}/items`, { type, id, action: "publish" })
          return id
        }
        const made: string[] = []
        const start = async (name: string) => {
          const release = await call("POST", "/api/releases", { name })
          made.push(`/api/releases/${release.id}`)
          return release
        }
        try {
          const footer = await start("Footer rewrite")
          await add(footer, "pages", { title: "Contact" })
          const menu = await start("Summer menu")
          await add(menu, "news", { category: "Events" })
          await call("POST", `/api/releases/${menu.id}/publish`)
          const spring = await start("Spring launch")
          const entry = await add(spring, "news", { title: "We open in April", category: "Announcements" })
          await call("PATCH", `/api/content/news/${entry}`, { title: "We open in March", version: 1 })
          await add(spring, "pages", { title: "Opening hours" })
          await add(spring, "news", { category: "Events" })
          await call("POST", `/api/releases/${spring.id}/schedule`, { at: "2031-03-17T09:00:00+00:00" })

          await page.goto("/admin/releases")
          await expect(page.getByRole("row").filter({ hasText: "Spring launch" })).toContainText("Scheduled")
          await expect(page.getByRole("link", { name: "Releases 1 failed" })).toBeVisible()
          await check(page, "releases", theme)
          await page.getByRole("link", { name: "Spring launch" }).click()
          await expect(page.getByText("Title needs a value")).toBeVisible()
          await check(page, "release", theme)
          await page.getByRole("button", { name: "Change time…" }).click()
          await expect(page.getByRole("dialog")).toBeVisible()
          await check(page, "release-schedule", theme, { screenshot: false })

          await page.goto(`/admin/releases/${menu.id}`)
          await expect(page.getByRole("alert")).toContainText("Nothing was published.")
          await check(page, "release-failed", theme, { screenshot: false })
          await page.goto(`/admin/c/news/${entry}`)
          await expect(page.getByRole("region", { name: "Release" })).toBeVisible()
          await check(page, "editor-release", theme, { screenshot: false })
        } finally {
          for (const path of made.reverse()) await call("DELETE", path)
        }
      })

      for (const [screen, heading] of [
        ["account", "Your account"],
        ["team", "Team"],
        ["invites", "Invites"],
        ["tokens", "Tokens"],
        ["files", "Files"],
        ["preview", "Preview"],
        ["webhooks", "Webhooks"],
      ] as const) {
        test(`${screen} settings`, async ({ page }) => {
          await page.goto(`/admin/settings/${screen}`)
          await expect(page.getByRole("heading", { name: heading, level: 2 })).toBeVisible()
          if (screen === "team") await expect(page.getByRole("combobox", { name: `Role for ${TEAMMATE.name}` })).toBeVisible()
          if (screen === "invites") await expect(page.getByRole("button", { name: /^Revoke/ }).first()).toBeVisible()
          if (screen === "files") await expect(page.getByRole("textbox", { name: "Files domain" })).toBeVisible()
          if (screen === "preview") await expect(page.getByRole("textbox", { name: "Website address" })).toBeVisible()
          if (screen === "webhooks") {
            await expect(page.getByText(/^No webhooks yet/)).toBeVisible()
            await page.getByRole("button", { name: "Add webhook" }).click()
            await page.getByRole("textbox", { name: "Name" }).fill("Website rebuild")
            await page.getByRole("textbox", { name: "Address" }).fill("http://127.0.0.1:4460/nothing-here")
            await check(page, "settings-webhooks-new", theme, { screenshot: false })
            await page.getByRole("button", { name: "Add", exact: true }).click()
            await expect(page.getByRole("textbox", { name: "Secret" })).toBeVisible()
            await check(page, "settings-webhooks-secret", theme, { screenshot: false })
            await page.getByRole("button", { name: "Done" }).click()
            await page.getByRole("button", { name: "Send test to Website rebuild" }).click()
            await expect(page.getByText("The test failed: it couldn't be reached.")).toBeVisible()
          }
          if (screen === "tokens") await expect(page.getByRole("cell", { name: "a11y website", exact: true }).first()).toBeVisible()
          await check(page, `settings-${screen}`, theme, { screenshot: screen === "team" || screen === "webhooks" })
          if (screen === "webhooks") {
            await page.getByRole("button", { name: "Delete Website rebuild" }).click()
            await page.getByRole("dialog").getByRole("button", { name: "Delete" }).click()
            await expect(page.getByText(/^No webhooks yet/)).toBeVisible()
          }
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
