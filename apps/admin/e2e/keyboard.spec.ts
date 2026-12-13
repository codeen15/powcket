import { expect, test, type Page } from "@playwright/test"
import { ownerState, powcket, readDrafts, tabTo } from "./support.ts"

// After each page is opened, everything here is done with the keyboard alone: no clicks, no filling in.
test.use({ storageState: async ({}, use) => use(ownerState()) })

const saved = (page: Page) => expect(page.getByTestId("save-state")).toHaveText("Saved")

test("creates and publishes a News entry with only the keyboard", async ({ page }) => {
  await page.goto("/admin/c/news")
  await tabTo(page, page.getByRole("button", { name: "New entry" }).first())
  await page.keyboard.press("Enter")
  await expect(page).toHaveURL(/\/admin\/c\/news\/new$/)

  await tabTo(page, page.getByLabel("Title"))
  await page.keyboard.type("Typed without a mouse")
  await tabTo(page, page.getByLabel("Category"))
  await page.keyboard.press("ArrowDown")
  await saved(page)
  await expect(page.getByLabel("Slug")).toHaveValue("typed-without-a-mouse")

  const publish = page.getByRole("button", { name: "Publish", exact: true }).first()
  await expect(publish).toBeEnabled()
  await tabTo(page, publish, { back: true })
  await page.keyboard.press("Enter")
  await expect(page.getByRole("navigation", { name: "Breadcrumb" }).locator("..").getByText("Published", { exact: true })).toBeVisible()

  const token = powcket("token", "create", "keyboard-news", "--scope", "drafts")
  const entry = (await readDrafts("news", token)).find((one) => one.title === "Typed without a mouse")
  expect(entry).toMatchObject({ slug: "typed-without-a-mouse", category: "Announcements" })
  expect(entry?.publishedVersion).not.toBeNull()
})

test("builds a page from three blocks and moves the last to the top with only the keyboard", async ({ page }) => {
  await page.goto("/admin/c/pages/new")
  await tabTo(page, page.getByLabel("Title"))
  await page.keyboard.type("Home")

  const addBlock = page.getByRole("button", { name: "Add block", exact: true })
  const add = async (search: string) => {
    await tabTo(page, addBlock)
    await page.keyboard.press("Enter")
    await expect(page.getByRole("combobox", { name: "Find a block" })).toBeFocused()
    await page.keyboard.type(search)
    await page.keyboard.press("Enter")
  }

  // Each new block takes the focus into its first field.
  await add("hero")
  await expect(page.getByLabel("Heading")).toBeFocused()
  await page.keyboard.type("Welcome")
  await add("rich")
  await page.keyboard.type("Some words")
  await add("latest")
  await expect(page.getByLabel("Count")).toBeFocused()
  await page.keyboard.type("3")
  await saved(page)

  // Pick up the last block by its handle, carry it two places up, and drop it.
  await tabTo(page, page.getByRole("button", { name: "Move Latest news" }), { back: true })
  await page.keyboard.press("Space")
  await expect(page.getByTestId("move-hint")).toContainText("position 3 of 3")
  await page.keyboard.press("ArrowUp")
  await expect(page.getByTestId("move-hint")).toContainText("position 2 of 3")
  await page.keyboard.press("ArrowUp")
  await expect(page.getByTestId("move-hint")).toContainText("position 1 of 3")
  await page.keyboard.press("Space")
  await expect(page.locator("[data-block-card] h2")).toHaveText(["Latest news", "Hero", "Rich text"])
  await saved(page)

  const token = powcket("token", "create", "keyboard-pages", "--scope", "drafts")
  const body = async () => {
    const home = (await readDrafts("pages", token)).find((one) => one.title === "Home")
    return home?.body as Array<Record<string, unknown>> | undefined
  }
  await expect.poll(async () => (await body())?.map((block) => block.type)).toEqual(["latestNews", "hero", "richText"])
  expect((await body())?.[0]).toMatchObject({ count: 3 })
  expect((await body())?.[1]).toMatchObject({ heading: "Welcome" })
})
