import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, beforeEach, expect, test } from "vitest"
import { createApp } from "../src/api/app.ts"
import { openDatabase, type Db } from "../src/db/open.ts"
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
      "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'",
    )
    expect(page.headers.get("x-frame-options")).toBe("DENY")
    expect(page.headers.get("referrer-policy")).toBe("same-origin")
  }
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

test("does not follow links out of the admin folder", async () => {
  const app = await setUp()
  await symlink(join(root, "secret.txt"), join(root, "admin", "assets", "link.txt"))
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
