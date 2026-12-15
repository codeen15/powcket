import AxeBuilder from "@axe-core/playwright"
import { expect, test, type BrowserContext, type Page } from "@playwright/test"
import { execFileSync } from "node:child_process"
import { cpSync, existsSync, mkdtempSync, readFileSync } from "node:fs"
import { createServer, type Server as HttpServer } from "node:http"
import { extname, join } from "node:path"
import { cli, joinAs, REPO, serve, setting, type Server } from "./support.ts"

// The example website in `powcket dev`, on its own server, database and owner. Each test builds on the one before.
test.describe.configure({ mode: "serial" })

const ADMIN_PORT = 4457
const ADMIN = `http://127.0.0.1:${ADMIN_PORT}`
const BUILT_PORT = 4459
const EXAMPLE = join(REPO, "examples/simple-site")
/** The library the example loads from a CDN. The test answers it, so the network isn't needed. */
const DAYJS = "https://cdn.jsdelivr.net/npm/dayjs@1.11.13/dayjs.min.js"
const PERSON = { name: "Wendy Website", email: "wendy@example.com", password: "correct horse battery staple" }

let powcket: Server
let context: BrowserContext
let dir: string
let website: string
let token: string

test.beforeAll(async ({ browser }) => {
  dir = mkdtempSync(join(setting("POWCKET_E2E_DIR"), "website-"))
  cpSync(join(EXAMPLE, "powcket.schema.ts"), join(dir, "powcket.schema.ts"))
  cpSync(join(EXAMPLE, "site"), join(dir, "site"), { recursive: true })
  powcket = await serve(["dev", "--schema", join(dir, "powcket.schema.ts"), "--database", join(dir, "data.db"), "--port", String(ADMIN_PORT)])
  website = /Website +(http:\/\/\S+)/.exec(powcket.output())![1]!
  token = cli("token", "create", "seed", "--scope", "write", "--database", join(dir, "data.db"))
  execFileSync(process.execPath, ["seed.ts"], { cwd: EXAMPLE, env: { ...process.env, POWCKET_URL: ADMIN, POWCKET_TOKEN: token } })

  context = await browser.newContext({ baseURL: ADMIN, viewport: { width: 1400, height: 800 } })
  const library = readFileSync(join(import.meta.dirname, "fixtures/dayjs.min.js"))
  await context.route(DAYJS, (route) =>
    route.fulfill({ body: library, contentType: "text/javascript", headers: { "access-control-allow-origin": "*" } }),
  )
  const page = await context.newPage()
  await joinAs(page, powcket.joinUrl, PERSON)
  await page.close()
})
test.afterAll(async () => {
  await context?.close()
  await powcket?.stop()
})

async function newsId(slug: string): Promise<string> {
  const query = encodeURIComponent(JSON.stringify({ where: { slug }, stage: "draft" }))
  const response = await fetch(`${ADMIN}/api/content/news?q=${query}`, { headers: { authorization: `Bearer ${token}` } })
  return ((await response.json()) as { data: { id: string }[] }).data[0]!.id
}
const heading = (page: Page) => page.getByRole("heading", { level: 1 })

test("the preview shows an edit before it is published, and open pages update when it is", async () => {
  const editor = await context.newPage()
  await editor.goto(`/admin/c/news/${await newsId("repair-days")}`)
  const title = editor.getByRole("textbox", { name: "Title", exact: true })
  await expect(title).toHaveValue("Repair days")
  const previewButton = editor.getByRole("button", { name: "Preview", exact: true })
  if ((await previewButton.getAttribute("aria-pressed")) === "false") await previewButton.click()
  const preview = editor.frameLocator('iframe[title^="Preview of"]')
  await expect(heading(preview as unknown as Page)).toHaveText("Repair days")

  const visitor = await context.newPage()
  await visitor.goto(`${website}/news/repair-days`)
  await expect(heading(visitor)).toHaveText("Repair days")

  await title.fill("Repair days, every month")
  await expect(editor.getByTestId("save-state")).toHaveText("Saved")
  await expect(heading(preview as unknown as Page)).toHaveText("Repair days, every month")
  await expect(heading(visitor)).toHaveText("Repair days")

  await editor.getByRole("button", { name: "Publish changes" }).click()
  await expect(heading(visitor)).toHaveText("Repair days, every month")
  await editor.close()
  await visitor.close()
})

test("the menu, a card and the library from the CDN work", async () => {
  const page = await context.newPage()
  await page.setViewportSize({ width: 400, height: 800 })
  await page.goto(website)
  const menu = page.getByRole("navigation", { name: "Main" })
  await expect(menu).toBeHidden()
  await page.getByRole("button", { name: "Menu" }).click()
  await expect(menu).toBeVisible()
  await expect(page.getByRole("button", { name: "Menu" })).toHaveAttribute("aria-expanded", "true")

  await page.getByRole("link", { name: "The workshop opens" }).click()
  await expect(page).toHaveURL(`${website}/news/the-workshop-opens`)
  await expect(heading(page)).toHaveText("The workshop opens")
  // Day.js wrote the date, so the library from the CDN ran, with its integrity checked.
  await expect(page.locator("time[data-formatted]")).toHaveText("2 March 2026")
  await page.close()
})

test("a script on the website can't use the admin's session", async () => {
  const page = await context.newPage()
  await page.goto(website)
  const result = await page.evaluate(async (admin) => {
    const read = await fetch(`${admin}/api/auth`, { credentials: "include" }).then(
      (response) => response.text().then(() => "read"),
      () => "refused",
    )
    const write = await fetch(`${admin}/api/content/news`, {
      method: "POST",
      credentials: "include",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ title: "From the website" }),
    }).then(
      (response) => String(response.status),
      () => "refused",
    )
    return { read, write, cookie: document.cookie }
  }, ADMIN)
  expect(result.read).toBe("refused")
  expect(["refused", "401", "403"]).toContain(result.write)
  expect(result.cookie).not.toContain("powcket_session")
  const query = encodeURIComponent(JSON.stringify({ where: { title: "From the website" }, stage: "draft" }))
  const drafts = await (await fetch(`${ADMIN}/api/content/news?q=${query}`, { headers: { authorization: `Bearer ${token}` } })).json()
  expect((drafts as { data: unknown[] }).data).toEqual([])
  await page.close()
})

test("axe finds nothing on the built website", async () => {
  const out = join(dir, "dist")
  cli("build", "--schema", join(dir, "powcket.schema.ts"), "--database", join(dir, "data.db"), "--out", out)
  const types: Record<string, string> = { ".html": "text/html; charset=utf-8", ".css": "text/css", ".js": "text/javascript", ".svg": "image/svg+xml" }
  // As a static host serves it: /about is about/index.html.
  const server: HttpServer = createServer((request, response) => {
    const path = decodeURIComponent(new URL(request.url!, "http://localhost").pathname)
    const file = [join(out, path), join(out, path, "index.html")].find((candidate) => existsSync(candidate) && extname(candidate) !== "")
    if (!file) return void response.writeHead(404).end()
    response.writeHead(200, { "content-type": types[extname(file)] ?? "application/octet-stream" }).end(readFileSync(file))
  })
  await new Promise<void>((resolve) => server.listen(BUILT_PORT, "127.0.0.1", resolve))
  try {
    const page = await context.newPage()
    for (const path of ["/", "/news", "/news/repair-days", "/about", "/404.html"]) {
      await page.goto(`http://127.0.0.1:${BUILT_PORT}${path}`)
      expect(await page.content()).not.toMatch(/_powcket|powcket:/)
      const { violations } = await new AxeBuilder({ page }).analyze()
      expect([path, violations.map(({ id, nodes }) => `${id}: ${nodes.map((node) => node.target.join(" ")).join(", ")}`)]).toEqual([path, []])
    }
    await page.close()
  } finally {
    await new Promise((resolve) => server.close(resolve))
  }
})
