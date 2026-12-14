import { expect, test, type Page } from "@playwright/test"
import { BASE_URL, clearLibrary, filesIn, ownerState, picture, PORT, powcket, tabTo } from "./support.ts"

test.use({ storageState: async ({}, use) => use(ownerState()) })
test.describe.configure({ mode: "serial" })

let token = ""
test.beforeAll(async () => {
  token = powcket("token", "create", "media e2e", "--scope", "write")
  await clearLibrary(token)
})

const png = (name: string, hue: number) => ({ name, mimeType: "image/png", buffer: picture(900, 600, hue) })
const saved = (page: Page) => expect(page.getByTestId("save-state")).toHaveText("Saved")
const publish = async (page: Page) => {
  await saved(page)
  await page.getByRole("button", { name: "Publish", exact: true }).first().click()
  await expect(page.getByRole("complementary", { name: "Details" }).getByText("Visitors see this version.")).toBeVisible()
}
async function read(collection: string, include: object): Promise<any[]> {
  const query = encodeURIComponent(JSON.stringify({ include }))
  const response = await fetch(`${BASE_URL}/api/content/${collection}?q=${query}`, { headers: { authorization: `Bearer ${token}` } })
  return ((await response.json()) as { data: any[] }).data
}
/** Drops a file on an element, the way the browser reports one dragged in from the computer. */
async function drop(page: Page, selector: string, name: string, content: Buffer) {
  const data = await page.evaluateHandle(
    ([name, base64]) => {
      const transfer = new DataTransfer()
      transfer.items.add(new File([Uint8Array.from(atob(base64!), (letter) => letter.charCodeAt(0))], name!, { type: "image/png" }))
      return transfer
    },
    [name, content.toString("base64")],
  )
  for (const type of ["dragenter", "dragover", "drop"]) await page.dispatchEvent(selector, type, { dataTransfer: data })
}

test("uploads by button and by drop, writes alt text and finds a file by name", async ({ page }) => {
  await page.goto("/admin/media")
  await page.getByLabel("Upload files").setInputFiles([png("storefront.png", 20), png("team.png", 120)])
  await expect(filesIn(page)).toHaveCount(2)
  await drop(page, "h1", "Café sign.png", picture(500, 500, 220))
  await expect(filesIn(page).first()).toHaveText("Café sign.png")

  // The preview was made in the browser, and is what the grid shows.
  const image = page.getByRole("option", { name: "storefront.png" }).locator("img")
  await expect(image).toHaveAttribute("src", /\/_thumb\.webp$/)
  expect(await image.evaluate((img: HTMLImageElement) => img.decode().then(() => [img.naturalWidth, img.naturalHeight]))).toEqual([400, 267])

  await page.getByRole("option", { name: "storefront.png" }).click()
  const details = page.getByRole("complementary", { name: "File details" })
  await expect(details.getByText(/^PNG, .*900 × 600$/)).toBeVisible()
  await details.getByLabel("Alt text").fill("The shop from the street")
  await page.keyboard.press("Tab")
  await expect(details.getByText("Saved")).toBeVisible()

  await page.getByRole("searchbox", { name: "Search names" }).fill("café SIGN")
  await expect(filesIn(page)).toHaveText(["Café sign.png"])
  await page.reload()
  await expect(filesIn(page)).toHaveText(["Café sign.png"])
})

test("chooses a file in an entry, uploads one in a block, and a website can show both", async ({ page, request }) => {
  await page.goto("/admin/c/news/new")
  await page.getByLabel("Title").fill("New storefront")
  const cover = page.getByRole("group", { name: "Cover" })
  await cover.getByRole("button", { name: "Choose a file" }).click()
  await page.getByRole("dialog").getByRole("option", { name: "storefront.png" }).click()
  await expect(cover.getByText("storefront.png")).toBeVisible()
  await expect(cover.getByText("No alt text yet")).toBeHidden()
  await publish(page)

  await page.goto("/admin/c/pages/new")
  await page.getByLabel("Title").fill("Welcome")
  await page.getByRole("button", { name: "Add block", exact: true }).click()
  await page.getByRole("combobox", { name: "Find a block" }).fill("hero")
  await page.keyboard.press("Enter")
  await page.getByLabel("Heading").fill("Hello")
  const image = page.getByRole("group", { name: "Image" })
  await image.getByLabel("Upload a file").setInputFiles(png("hero.png", 180))
  await expect(image.getByText("hero.png")).toBeVisible()
  await publish(page)

  const news = (await read("news", { cover: true })).find((entry) => entry.title === "New storefront")
  expect(news.cover).toMatchObject({ name: "storefront.png", type: "image/png", width: 900, height: 600, alt: "The shop from the street" })
  const welcome = (await read("pages", { body: true })).find((entry) => entry.title === "Welcome")
  expect(welcome.body[0].image.name).toBe("hero.png")
  const file = await request.get(welcome.body[0].image.url)
  expect([file.status(), file.headers()["content-type"]]).toEqual([200, "image/png"])
  expect(await file.body()).toEqual(picture(900, 600, 180))
})

test("serves files from a domain of their own, where nothing else answers", async ({ page, request }) => {
  await page.goto("/admin/settings/files")
  const domain = page.getByRole("textbox", { name: "Files domain" })
  await domain.fill("http://localhost:1")
  await page.getByRole("button", { name: "Check and save" }).click()
  await expect(page.getByText(/^powcket didn't answer at this address/)).toBeVisible()

  // The same server under another name, as a domain that points at powcket.
  const other = `http://localhost:${PORT}`
  await domain.fill(other)
  await page.getByRole("button", { name: "Check and save" }).click()
  await expect(page.getByText(`Saved. New links use ${other}.`)).toBeVisible()
  try {
    const { cover } = (await read("news", { cover: true })).find((entry) => entry.title === "New storefront")
    expect(cover.url).toMatch(new RegExp(`^${other}/files/`))
    expect((await request.get(cover.url)).status()).toBe(200)
    for (const path of ["/admin", "/admin/login", "/api/health"]) expect((await request.get(other + path)).status()).toBe(404)
    // The admin goes on showing files from its own address.
    await page.goto("/admin/media")
    const image = page.getByRole("option", { name: "storefront.png" }).locator("img")
    expect(await image.evaluate((img: HTMLImageElement) => img.decode().then(() => img.naturalWidth))).toBe(400)
  } finally {
    await page.goto("/admin/settings/files")
    await domain.fill("")
    await page.getByRole("button", { name: "Check and save" }).click()
    await expect(page.getByText(`Saved. New links use ${BASE_URL}.`)).toBeVisible()
  }
})

test("deletes a used file after a warning, and the entry says so", async ({ page }) => {
  await page.goto("/admin/media")
  await page.getByRole("option", { name: "storefront.png" }).click()
  const details = page.getByRole("complementary", { name: "File details" })
  await expect(details.getByText("Used in 1 entry")).toBeVisible()
  await details.getByRole("button", { name: "Delete file" }).click()
  const dialog = page.getByRole("dialog", { name: "Delete storefront.png?" })
  await expect(dialog.getByRole("link", { name: "News: New storefront" })).toBeVisible()
  await dialog.getByRole("button", { name: "Delete file" }).click()
  await expect(page.getByRole("option", { name: "storefront.png" })).toHaveCount(0)

  expect((await read("news", { cover: true })).find((entry) => entry.title === "New storefront").cover).toBeNull()
  await page.goto("/admin/c/news")
  await page.getByRole("link", { name: "New storefront" }).click()
  await expect(page.getByRole("group", { name: "Cover" }).getByText("This file was deleted.")).toBeVisible()
})

test("chooses and removes a file with only the keyboard", async ({ page }) => {
  await page.goto("/admin/c/news")
  await page.getByRole("link", { name: "New storefront" }).click()
  const cover = page.getByRole("group", { name: "Cover" })
  await tabTo(page, cover.getByRole("button", { name: "Replace" }))
  await page.keyboard.press("Enter")
  const dialog = page.getByRole("dialog", { name: "Choose a file" })
  await expect(dialog.getByRole("searchbox", { name: "Search names" })).toBeFocused()
  await tabTo(page, filesIn(dialog).first())
  await page.keyboard.press("ArrowRight")
  await expect(filesIn(dialog).nth(1)).toBeFocused()
  const name = await filesIn(dialog).nth(1).textContent()
  await page.keyboard.press("Enter")
  await expect(dialog).toBeHidden()
  await expect(cover.getByText(name!)).toBeVisible()
  await expect(cover.getByRole("button", { name: "Replace" })).toBeFocused()
  await tabTo(page, cover.getByRole("button", { name: "Remove" }))
  await page.keyboard.press("Enter")
  await expect(cover.getByRole("button", { name: "Choose a file" })).toBeFocused()
  await saved(page)
})
