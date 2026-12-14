import { expect, test, type Page } from "@playwright/test"
import { readFileSync } from "node:fs"
import { check } from "./check.ts"
import { ownerState, setting, tabTo } from "./support.ts"

// Each test builds on the one before: groups are made, moved and used, and the last one takes them away again, so the
// other files find the menu they expect.
test.describe.configure({ mode: "serial" })
test.use({ storageState: async ({}, use) => use(ownerState()) })

const PANEL = "/admin/content-types?type=menu"
const nav = (page: Page) => page.getByRole("navigation", { name: "Main" })
const menuText = () => {
  const text = readFileSync(setting("POWCKET_E2E_SCHEMA"), "utf8")
  return text.includes("menu:") ? text.slice(text.indexOf("menu:")) : ""
}
const groupNames = (page: Page) => page.getByRole("textbox", { name: "Group name" }).evaluateAll((inputs) => inputs.map((input) => (input as HTMLInputElement).value))

/** Saves, and returns the summary's text. */
async function save(page: Page): Promise<string> {
  await page.getByRole("button", { name: "Save changes" }).click()
  const dialog = page.getByRole("dialog", { name: "Save changes?" })
  const summary = await dialog.innerText()
  await dialog.getByRole("button", { name: "Save changes" }).click()
  await expect(dialog).toBeHidden()
  await expect(page.getByRole("status").filter({ hasText: "Saved" })).toBeVisible()
  return summary
}

async function addGroup(page: Page, name: string, types: string[]): Promise<void> {
  // Enter, Tab and Space only, so this also shows the panel needs no mouse
  await page.getByRole("button", { name: "New group" }).focus()
  await page.keyboard.press("Enter")
  await page.keyboard.type(name)
  await page.keyboard.press("Enter")
  await expect(page.getByRole("button", { name: `Add types to ${name}` })).toBeFocused()
  await page.keyboard.press("Enter")
  const dialog = page.getByRole("dialog", { name: `Add types to ${name}` })
  for (const type of types) {
    await tabTo(page, dialog.getByRole("checkbox", { name: type }))
    await page.keyboard.press("Space")
  }
  await tabTo(page, dialog.getByRole("button", { name: "Add", exact: true }))
  await page.keyboard.press("Enter")
  await expect(dialog).toBeHidden()
}

test("makes two groups with the keyboard, and saves them to the schema file and the left menu", async ({ page }) => {
  await page.goto("/admin/content-types")
  await page.getByRole("navigation", { name: "Types" }).getByRole("link", { name: /^Menu groups/ }).click()
  await addGroup(page, "Site", ["Pages"])
  await addGroup(page, "Newsroom", ["Authors", "News"])
  await expect(page.getByText("1 unsaved change")).toBeVisible()

  const summary = await save(page)
  expect(summary).toContain("Change the menu groups")
  expect(summary).not.toContain("Content that will be lost")
  expect(menuText()).toContain('{ label: "Site", items: ["pages"] }')
  expect(menuText()).toContain('{ label: "Newsroom", items: ["news", "authors"] }')

  const newsroom = nav(page).getByRole("button", { name: "Newsroom" })
  await expect(newsroom).toHaveAttribute("aria-expanded", "false")
  await expect(nav(page).getByRole("link", { name: "News", exact: true })).toBeHidden()
})

test("moves a group by dragging, and a type with the keyboard", async ({ page }) => {
  await page.goto(PANEL)
  await expect.poll(() => groupNames(page)).toEqual(["Site", "Newsroom"])
  const from = (await page.getByRole("button", { name: "Move group Newsroom" }).boundingBox())!
  const to = (await page.getByRole("button", { name: "Move group Site" }).boundingBox())!
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2)
  await page.mouse.down()
  await page.mouse.move(from.x + from.width / 2, to.y + to.height / 2, { steps: 12 })
  await page.mouse.up()
  await expect.poll(() => groupNames(page)).toEqual(["Newsroom", "Site"])

  await tabTo(page, page.getByRole("button", { name: "Move Authors" }))
  await page.keyboard.press("Space")
  await expect(page.getByTestId("move-hint")).toContainText("position 2 of 2")
  await page.keyboard.press("ArrowUp")
  await expect(page.getByTestId("move-hint")).toContainText("position 1 of 2")
  await page.keyboard.press("Space")
  await expect(page.getByRole("list", { name: "Types in Newsroom" }).getByRole("listitem")).toHaveText(["Authors", "News"])

  await save(page)
  const text = menuText()
  expect(text).toContain('items: ["authors", "news"]')
  expect(text.indexOf("Newsroom")).toBeLessThan(text.indexOf("Site"))
})

test("the left menu opens a group, and remembers it", async ({ page }) => {
  await page.goto("/admin/media")
  const newsroom = nav(page).getByRole("button", { name: "Newsroom" })
  await newsroom.focus()
  await page.keyboard.press("Enter")
  await expect(newsroom).toHaveAttribute("aria-expanded", "true")
  // The next Tab is the first type inside
  await page.keyboard.press("Tab")
  await expect(nav(page).getByRole("link", { name: "Authors" })).toBeFocused()

  await page.reload()
  await expect(newsroom).toHaveAttribute("aria-expanded", "true")
  await nav(page).getByRole("link", { name: "News", exact: true }).click()
  await expect(page.getByRole("link", { name: "Spring opening hours" })).toBeVisible()
  await newsroom.click()
  await expect(newsroom).toHaveAttribute("aria-current", "true")
})

for (const theme of ["light", "dark"] as const)
  test(`the menu and the panel are accessible in the ${theme} theme`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: theme })
    await page.goto(PANEL)
    await nav(page).getByRole("button", { name: "Newsroom" }).click()
    await expect(page.getByRole("button", { name: "Add types to Newsroom" })).toBeVisible()
    await check(page, "menu-groups", theme)
    // A closed group that holds the current page looks different, and so does a name that can't be saved
    await page.getByRole("textbox", { name: "Group name" }).first().fill("")
    await expect(page.getByText("Enter a name.")).toBeVisible()
    await check(page, "menu-groups-problem", theme, { screenshot: false })
    await page.getByRole("button", { name: "Add types to Site" }).click()
    await expect(page.getByRole("dialog", { name: "Add types to Site" })).toBeVisible()
    await check(page, "menu-groups-add", theme, { screenshot: false })

    await page.goto("/admin/c/news")
    await nav(page).getByRole("button", { name: "Newsroom" }).click()
    await expect(nav(page).getByRole("button", { name: "Newsroom" })).toHaveAttribute("aria-current", "true")
    await check(page, "menu-closed", theme, { screenshot: false })
  })

test("deleting the groups leaves the types, and the file as it was", async ({ page }) => {
  await page.goto(PANEL)
  await page.getByRole("button", { name: "Delete Newsroom" }).click()
  await page.getByRole("button", { name: "Delete Site" }).click()
  await expect(page.getByText(/No groups yet/)).toBeVisible()
  await save(page)
  expect(menuText()).toBe("")
  await expect(nav(page).getByRole("link", { name: "News", exact: true })).toBeVisible()
})
