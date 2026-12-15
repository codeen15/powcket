import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, beforeEach, expect, test, vi } from "vitest"
import { createApp } from "../src/api/app.ts"
import { openDatabase, type Db } from "../src/db/open.ts"
import { saveSetting } from "../src/settings.ts"
import { openContentApp } from "./access.ts"
import { blogSchema } from "./fixtures.ts"

let root: string
let db: Db
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "powcket-admin-"))
  db = openDatabase(":memory:")
})
afterEach(async () => {
  await db.close()
  await rm(root, { recursive: true, force: true })
})

/** An app that serves `<root>/admin`, which holds a page and one hashed script. */
async function setUp(build = true) {
  const adminDir = join(root, "admin")
  await mkdir(join(adminDir, "assets"), { recursive: true })
  if (build) {
    await writeFile(join(adminDir, "index.html"), '<!doctype html><div id="root"></div>')
    await writeFile(join(adminDir, "assets", "app-abc123.js"), "console.log(1)")
    await writeFile(join(adminDir, "favicon.ico"), "icon")
  }
  await writeFile(join(root, "secret.txt"), "secret")
  const { options, tokens } = await openContentApp(db, blogSchema)
  return Object.assign(createApp({ ...options, adminDir }), { token: tokens.read })
}

/** An app whose admin folder doesn't exist at all. */
async function setUpEmpty() {
  const { options } = await openContentApp(db, blogSchema)
  return createApp({ ...options, adminDir: join(root, "nothing-here") })
}

test("serves hashed assets for a year and pages with no-store", async () => {
  const app = await setUp()
  const asset = await app.request("/admin/assets/app-abc123.js")
  expect(asset.status).toBe(200)
  expect(asset.headers.get("cache-control")).toBe("public, max-age=31536000, immutable")
  expect(asset.headers.get("content-type")).toContain("text/javascript")
  const page = await app.request("/admin/c/posts/123")
  expect(await page.text()).toContain('<div id="root">')
  expect(page.headers.get("cache-control")).toBe("no-store")
  expect(page.headers.get("content-type")).toContain("text/html")
  const icon = await app.request("/admin/favicon.ico")
  expect(icon.headers.get("cache-control")).toBe("no-store")
  expect(icon.headers.get("content-type")).toBe("image/x-icon")
})

test("sends the security headers on pages", async () => {
  const app = await setUp()
  for (const path of ["/admin", "/admin/", "/admin/c/posts"]) {
    const page = await app.request(path)
    expect(page.status).toBe(200)
    expect(page.headers.get("content-security-policy")).toBe(
      "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; frame-src 'none'; frame-ancestors 'none'",
    )
    expect(page.headers.get("x-frame-options")).toBe("DENY")
    expect(page.headers.get("referrer-policy")).toBe("same-origin")
  }
})

test("only allows frames with the website, as it is set now", async () => {
  const withPages = structuredClone(blogSchema) as any
  withPages.collections.posts.previewUrl = "/posts/{slug}"
  withPages.collections.tags.previewUrl = "https://tags.example.com/{id}"
  withPages.singletons.siteSettings.previewUrl = "https://tags.example.com/"
  const adminDir = join(root, "admin")
  await mkdir(adminDir, { recursive: true })
  await writeFile(join(adminDir, "index.html"), "<p>")
  const { options } = await openContentApp(db, withPages)
  const app = createApp({ ...options, adminDir })
  const frames = async () => /frame-src ([^;]*)/.exec((await app.request("/admin/")).headers.get("content-security-policy")!)![1]
  expect(await frames()).toBe("https://tags.example.com")
  await saveSetting(db.kysely, "websiteUrl", "https://www.example.com")
  expect(await frames()).toBe("https://www.example.com https://tags.example.com")
  expect((await app.request("/admin/")).headers.get("content-security-policy")).toContain("frame-ancestors 'none'")
})

test("the admin still opens when its settings can't be read", async () => {
  await setUp()
  const { options } = await openContentApp(db, blogSchema)
  const app = createApp({ ...options, adminDir: join(root, "admin"), publicUrl: "http://localhost" })
  await db.kysely.schema.dropTable("_settings").execute()
  const log = vi.spyOn(console, "error").mockImplementation(() => {})
  const page = await app.request("/admin/")
  expect(log).toHaveBeenCalledOnce()
  log.mockRestore()
  expect(page.status).toBe(200)
  expect(page.headers.get("content-security-policy")).toContain("frame-src 'none'")
})

test("sends the page headers on real .html files too", async () => {
  const app = await setUp()
  const page = await app.request("/admin/index.html")
  expect(page.status).toBe(200)
  expect(page.headers.get("cache-control")).toBe("no-store")
  expect(page.headers.get("content-security-policy")).toContain("default-src 'self'")
  expect(page.headers.get("x-frame-options")).toBe("DENY")
  expect(page.headers.get("referrer-policy")).toBe("same-origin")
})

test("answers 404 for a missing file under assets, not the page", async () => {
  const app = await setUp()
  for (const path of ["/admin/assets/RichTextEditor-old123.js", "/admin/assets/missing.css", "/admin/assets/"]) {
    const response = await app.request(path)
    expect([path, response.status]).toEqual([path, 404])
    expect(response.headers.get("cache-control")).toBe("no-store")
    expect(response.headers.get("x-content-type-options")).toBe("nosniff")
    expect(await response.text()).not.toContain('<div id="root">')
  }
})

test("serves assets without needing the page", async () => {
  const app = await setUp()
  await rm(join(root, "admin", "index.html"))
  const asset = await app.request("/admin/assets/app-abc123.js")
  expect(asset.status).toBe(200)
  expect(await asset.text()).toBe("console.log(1)")
  expect((await app.request("/admin/c/posts")).status).toBe(503)
})

test("tells browsers not to guess content types", async () => {
  const app = await setUp()
  for (const path of ["/admin/", "/admin/c/posts", "/admin/assets/app-abc123.js", "/admin/favicon.ico", "/admin/index.html"]) {
    const response = await app.request(path)
    expect([path, response.headers.get("x-content-type-options")]).toEqual([path, "nosniff"])
  }
  const notBuilt = await (await setUpEmpty()).request("/admin/")
  expect(notBuilt.headers.get("x-content-type-options")).toBe("nosniff")
})

test("redirects / to /admin/", async () => {
  const app = await setUp()
  const response = await app.request("/")
  expect(response.status).toBe(302)
  expect(response.headers.get("location")).toBe("/admin/")
})

test("refuses paths that leave the admin folder", async () => {
  const app = await setUp()
  for (const path of [
    "/admin/..%2f..%2fsecret.txt",
    "/admin/..%2fsecret.txt",
    "/admin/../secret.txt",
    "/admin/%2e%2e/secret.txt",
    "/admin/assets/..%2f..%2fsecret.txt",
    "/admin/%00",
    "/admin/%",
  ]) {
    const response = await app.request(path)
    const text = await response.text()
    expect([path, text.includes("secret")]).toEqual([path, false])
    expect([path, response.status === 404 || text.includes('<div id="root">')]).toEqual([path, true])
  }
})

test("does not follow links out of the admin folder", async ({ skip }) => {
  const app = await setUp()
  try {
    await symlink(join(root, "secret.txt"), join(root, "admin", "assets", "link.txt"))
  } catch (error) {
    // Windows only lets administrators and developer mode make symlinks.
    if ((error as NodeJS.ErrnoException).code === "EPERM") return skip("this account can't make symlinks")
    throw error
  }
  const response = await app.request("/admin/assets/link.txt")
  expect(await response.text()).not.toContain("secret")
})

test("only serves GET and HEAD, and only under /admin/", async () => {
  const app = await setUp()
  const head = await app.request("/admin/", { method: "HEAD" })
  expect(head.status).toBe(200)
  const post = await app.request("/admin/", { method: "POST", headers: { "content-type": "application/json" }, body: "{}" })
  expect(post.status).toBe(404)
  for (const path of ["/administrator", "/admin-x/", "/adminx"]) {
    const response = await app.request(path)
    expect([path, response.status, ((await response.json()) as any).error.code]).toEqual([path, 404, "not_found"])
  }
})

test("explains how to build the admin when it's missing", async () => {
  const app = await setUp(false)
  for (const path of ["/admin", "/admin/", "/admin/c/posts"]) {
    const response = await app.request(path)
    expect(response.status).toBe(503)
    expect(response.headers.get("cache-control")).toBe("no-store")
    expect(response.headers.get("content-type")).toContain("text/plain")
    expect(await response.text()).toContain("pnpm --filter admin build")
  }
})

test("leaves the API alone", async () => {
  const app = await setUp()
  const response = await app.request("/api/unknown", { headers: { authorization: `Bearer ${app.token}` } })
  expect(response.status).toBe(404)
  expect(((await response.json()) as any).error.code).toBe("not_found")
  const health = await app.request("/api/health")
  expect(health.status).toBe(200)
  expect(health.headers.get("cache-control")).toBe("no-store")
})

test("in dev, the admin may show the website at both of its names", async () => {
  const adminDir = join(root, "admin")
  await mkdir(adminDir, { recursive: true })
  await writeFile(join(adminDir, "index.html"), "<p>")
  const { options } = await openContentApp(db, blogSchema)
  const websiteFor = (host: string) => `http://${host.startsWith("localhost") ? "127.0.0.1" : "localhost"}:4401`
  const app = createApp({ ...options, adminDir, websiteFor })
  const policy = (await app.request("/admin/")).headers.get("content-security-policy")!
  expect(/frame-src ([^;]*)/.exec(policy)![1]).toBe("http://localhost:4401 http://127.0.0.1:4401")
})
