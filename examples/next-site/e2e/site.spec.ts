import { spawnSync } from "node:child_process"
import { copyFileSync, cpSync, mkdtempSync, readFileSync, symlinkSync, writeFileSync } from "node:fs"
import { join, relative } from "node:path"
import { expect, test, type Page } from "@playwright/test"
import { ownerState, REPO, setting, tabTo } from "../../../apps/admin/e2e/support.ts"
import { SITE, SITE_DIR } from "./constants.ts"

// The story from powcket's design, in order: each part builds on the one before, on content from the seed script.
test.describe.configure({ mode: "serial" })
// Wide enough for the preview to open beside the entry.
test.use({ storageState: async ({}, use) => use(ownerState()), viewport: { width: 1400, height: 800 } })

const saved = (page: Page) => expect(page.getByTestId("save-state")).toHaveText("Saved")
const preview = (page: Page) => page.frameLocator('iframe[title^="Preview of"]')

/** Opens a page of the website until `check` passes. The webhook refreshes it a moment after publishing. */
async function eventually(site: Page, path: string, check: () => Promise<void>): Promise<void> {
  await expect(async () => {
    await site.goto(`${SITE}${path}`)
    await check()
  }).toPass({ timeout: 20_000 })
}

/** Publishes the open entry. */
async function publish(page: Page): Promise<void> {
  await page.getByRole("button", { name: /^Publish( changes)?$/ }).first().click()
  await expect(page.getByRole("navigation", { name: "Breadcrumb" }).locator("..").getByText("Published", { exact: true })).toBeVisible()
}

/**
 * Type-checks a copy of the site whose `powcket.schema.ts` is the file at `schema`, with a file added that reads
 * `news.subtitle` through the site's client. The copy uses the site's packages, so it is checked as the site is.
 * Returns what tsc printed, and whether it passed.
 */
function typecheck(schema: string): { passed: boolean; output: string } {
  const site = join(mkdtempSync(join(setting("POWCKET_E2E_DIR"), "typecheck-")), "site")
  const skipped = new Set(["node_modules", ".next", "e2e", "test"])
  cpSync(SITE_DIR, site, { recursive: true, filter: (from) => !skipped.has(relative(SITE_DIR, from).split(/[\\/]/)[0]!) })
  copyFileSync(schema, join(site, "powcket.schema.ts"))
  // A junction on Windows, which needs no special rights. Elsewhere the type is ignored.
  symlinkSync(join(SITE_DIR, "node_modules"), join(site, "node_modules"), "junction")
  writeFileSync(
    join(site, "lib/probe.ts"),
    `import { cms } from "./cms.ts"

export async function subtitleOf(slug: string): Promise<string | null | undefined> {
  return (await cms().news.findOne({ where: { slug } }))?.subtitle
}
`,
  )
  const result = spawnSync(process.execPath, [join(REPO, "node_modules/typescript/bin/tsc"), "-p", "tsconfig.json", "--pretty", "false"], { cwd: site, encoding: "utf8" })
  return { passed: result.status === 0, output: `${result.stdout}${result.stderr}` }
}

test("adds a Subtitle field to News by clicking, and the site type-checks with it", async ({ page }) => {
  await page.goto("/admin/content-types?type=collections.news")
  await page.getByRole("button", { name: "Add field" }).click()
  await page.getByRole("menu", { name: "Field types" }).getByRole("menuitem", { name: "Text", exact: true }).click()
  const naming = page.getByRole("group", { name: "New text field" })
  await naming.getByRole("textbox", { name: "Label" }).fill("Subtitle")
  await naming.getByRole("button", { name: "Add" }).click()

  await page.getByRole("button", { name: "Save changes" }).click()
  const dialog = page.getByRole("dialog", { name: "Save changes?" })
  await expect(dialog).toContainText('Add field "subtitle" to "news"')
  await dialog.getByRole("button", { name: "Save changes" }).click()
  await expect(dialog).toBeHidden()
  expect(readFileSync(setting("POWCKET_E2E_SCHEMA"), "utf8")).toContain("subtitle:")

  expect(typecheck(setting("POWCKET_E2E_SCHEMA"))).toEqual({ passed: true, output: "" })
  // The committed schema doesn't have the field, so the same file fails there, and only that file.
  const committed = typecheck(join(SITE_DIR, "powcket.schema.ts"))
  expect(committed.passed).toBe(false)
  const errors = committed.output.split("\n").filter((line) => line.includes("error TS"))
  expect(errors).toEqual([expect.stringMatching(/^lib\/probe\.ts\(\d+,\d+\): error TS2339: Property 'subtitle' does not exist/)])
})

test("edits a draft, sees it in the preview, and sees it live once published", async ({ page }) => {
  const summary = "Two more berths, open from Monday"
  const article = await page.context().newPage()
  await article.goto(`${SITE}/news/new-berth-at-the-east-quay`)
  await expect(article.getByRole("article")).toContainText("The east quay now has room for two more vessels.")

  await page.goto("/admin/c/news")
  await page.getByRole("link", { name: "A new berth at the east quay" }).click()
  const box = page.getByRole("textbox", { name: "Summary", exact: true })
  await expect(box).toHaveValue("The east quay now has room for two more vessels.")
  const previewButton = page.getByRole("button", { name: "Preview", exact: true })
  if ((await previewButton.getAttribute("aria-pressed")) === "false") await previewButton.click()
  await expect(preview(page).getByRole("heading", { level: 1 })).toHaveText("A new berth at the east quay")

  await box.fill(summary)
  await saved(page)
  await expect(preview(page).getByText(summary)).toBeVisible()
  // Visitors still see what is published.
  await article.reload()
  await expect(article.getByRole("article")).not.toContainText(summary)

  await publish(page)
  await eventually(article, "/news/new-berth-at-the-east-quay", () => expect(article.getByRole("article")).toContainText(summary, { timeout: 1_000 }))
})

test("adds a block to the home page and reorders them with the keyboard, and the site follows", async ({ page }) => {
  const heading = "Open day on the east quay"
  const home = await page.context().newPage()
  const blocks = () => home.locator("main > *").evaluateAll((elements) => elements.map((element) => element.className))
  await home.goto(SITE)
  expect(await blocks()).toEqual(["hero", "prose", "latest-news", "call-to-action"])

  await page.goto("/admin/c/pages")
  await page.getByRole("link", { name: "Home" }).click()
  const cards = page.locator("[data-block-card] h2")
  await expect(cards).toHaveText(["Hero", "Rich text", "Latest news", "Call to action"])

  // A second hero goes at the end, where new blocks are added.
  await page.getByRole("button", { name: "Add block", exact: true }).click()
  await page.getByRole("combobox", { name: "Find a block" }).fill("hero")
  await page.keyboard.press("Enter")
  await page.locator("[data-block-card]").last().getByLabel("Heading").fill(heading)
  await expect(cards).toHaveText(["Hero", "Rich text", "Latest news", "Call to action", "Hero"])
  await saved(page)

  // Pick up the call to action by its handle, carry it one place up, and drop it.
  await tabTo(page, page.getByRole("button", { name: "Move Call to action" }))
  await page.keyboard.press("Space")
  await expect(page.getByTestId("move-hint")).toContainText("position 4 of 5")
  await page.keyboard.press("ArrowUp")
  await expect(page.getByTestId("move-hint")).toContainText("position 3 of 5")
  await page.keyboard.press("Space")
  await expect(cards).toHaveText(["Hero", "Rich text", "Call to action", "Latest news", "Hero"])
  await saved(page)
  await publish(page)

  await eventually(home, "/", async () => expect(await blocks()).toEqual(["hero", "prose", "call-to-action", "latest-news", "hero"]))
  await expect(home.locator("main > .hero").last().getByRole("heading", { level: 1 })).toHaveText(heading)
})

test("a newly published entry appears on the kept news list and home page, refreshed by the webhook", async ({ page }) => {
  const title = "Night shifts at the yard"
  const site = await page.context().newPage()
  await site.goto(`${SITE}/news`)
  await expect(site.getByRole("heading", { name: "News", level: 1 })).toBeVisible()
  await expect(site.getByRole("link", { name: title })).toHaveCount(0)

  await page.goto("/admin/c/news/new")
  await page.getByRole("textbox", { name: "Title", exact: true }).fill(title)
  await saved(page)
  await publish(page)

  await eventually(site, "/news", () => expect(site.getByRole("main").getByRole("link", { name: title })).toBeVisible({ timeout: 1_000 }))
  await eventually(site, "/", () => expect(site.locator(".latest-news").getByRole("link", { name: title })).toBeVisible({ timeout: 1_000 }))
})
