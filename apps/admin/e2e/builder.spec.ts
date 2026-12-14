import { expect, test, type Page } from "@playwright/test"
import { readFileSync } from "node:fs"
import { ownerState, setting, tabTo } from "./support.ts"

// Each test builds on the one before: the field is added, renamed, then moved. `powcket dev` runs on a copy of the
// test schema, so the committed file never changes.
test.describe.configure({ mode: "serial" })
test.use({ storageState: async ({}, use) => use(ownerState()) })

const schemaText = () => readFileSync(setting("POWCKET_E2E_SCHEMA"), "utf8")
/** The News part of the schema file. */
const newsText = () => {
  const text = schemaText()
  return text.slice(text.indexOf("news:"), text.indexOf("pages:"))
}
const fieldNames = (page: Page) =>
  page.getByRole("list", { name: "Fields" }).locator("[data-field-row]").evaluateAll((rows) => rows.map((row) => row.getAttribute("data-field-row")))

/** Saves the working copy: Save changes, then Save changes again in the summary. Returns the summary's text. */
async function save(page: Page): Promise<string> {
  await page.getByRole("button", { name: "Save changes" }).click()
  const dialog = page.getByRole("dialog", { name: "Save changes?" })
  await expect(dialog).toBeVisible()
  const summary = await dialog.innerText()
  await dialog.getByRole("button", { name: "Save changes" }).click()
  await expect(dialog).toBeHidden()
  await expect(page.getByRole("status").filter({ hasText: "Saved" })).toBeVisible()
  return summary
}

/** Opens the News entry that editing.spec.ts made. */
async function openEntry(page: Page): Promise<void> {
  await page.goto("/admin/c/news")
  await page.getByRole("link", { name: "Spring opening hours" }).click()
  await expect(page.getByLabel("Title")).toHaveValue("Spring opening hours")
}

test("adds a Summary text field to News by clicking, and saves it to the schema file", async ({ page }) => {
  await page.goto("/admin/content-types")
  await expect(page.getByText("Changes are saved to powcket.schema.ts")).toBeVisible()
  // The first collection is selected
  await expect(page.getByRole("navigation", { name: "Types" }).getByRole("link", { name: /^News/ })).toHaveAttribute("aria-current", "page")

  await page.getByRole("button", { name: "Add field" }).click()
  await page.getByRole("menu", { name: "Field types" }).getByRole("menuitem", { name: "Text", exact: true }).click()
  const naming = page.getByRole("group", { name: "New text field" })
  await naming.getByRole("textbox", { name: "Label" }).fill("Summary")
  await naming.getByRole("button", { name: "Add" }).click()
  await expect(page.getByRole("complementary", { name: "Field settings" }).getByRole("heading", { name: "Summary" })).toBeVisible()
  await expect(page.getByText("1 unsaved change")).toBeVisible()

  expect(await save(page)).toContain('Add field "summary" to "news"')
  expect(newsText()).toContain("summary:")

  await openEntry(page)
  await page.getByLabel("Summary").fill("Longer hours from March")
  await expect(page.getByTestId("save-state")).toHaveText("Saved")
})

test("renames the field to Abstract and keeps the value typed before", async ({ page }) => {
  await page.goto("/admin/content-types?type=collections.news&field=summary")
  const settings = page.getByRole("complementary", { name: "Field settings" })
  await settings.getByRole("textbox", { name: "Label" }).fill("Abstract")
  await settings.getByRole("textbox", { name: "Name in code" }).fill("abstract")
  await expect(settings.getByText("Renaming keeps existing values. Code that uses the old name needs updating.")).toBeVisible()

  const summary = await save(page)
  expect(summary).toContain('Rename field "summary" to "abstract" in "news"')
  expect(summary).not.toContain("Content that will be lost")
  expect(newsText()).toContain("abstract:")
  expect(newsText()).not.toContain("summary:")

  await openEntry(page)
  await expect(page.getByLabel("Abstract")).toHaveValue("Longer hours from March")
})

test("moves a field with the keyboard, and the schema file's order follows", async ({ page }) => {
  await page.goto("/admin/content-types?type=collections.news")
  await expect.poll(() => fieldNames(page)).toEqual(["title", "slug", "category", "body", "cover", "abstract"])

  // Pick up Abstract by its handle, carry it one place up, and drop it
  await tabTo(page, page.getByRole("button", { name: "Move Abstract" }))
  await page.keyboard.press("Space")
  await expect(page.getByTestId("move-hint")).toContainText("position 6 of 6")
  await page.keyboard.press("ArrowUp")
  await expect(page.getByTestId("move-hint")).toContainText("position 5 of 6")
  await page.keyboard.press("Space")
  await expect.poll(() => fieldNames(page)).toEqual(["title", "slug", "category", "body", "abstract", "cover"])

  expect(await save(page)).toContain('Reorder the fields of "news"')
  const news = newsText()
  const order = ["title:", "slug:", "category:", "body:", "abstract:", "cover:"].map((name) => news.indexOf(name))
  expect(order.every((at) => at >= 0)).toBe(true)
  expect(order).toEqual(order.toSorted((a, b) => a - b))
})
