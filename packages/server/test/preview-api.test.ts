import { defineSchema } from "@powcket/schema"
import { afterEach, expect, test } from "vitest"
import { createApp } from "../src/api/app.ts"
import { openDatabase } from "../src/db/open.ts"
import { openApp, send, type Call } from "./access.ts"

const schema = defineSchema({
  collections: {
    posts: {
      id: "c_posts",
      previewUrl: "/posts/{slug}",
      fields: { title: { id: "f_title", type: "text", required: true }, slug: { id: "f_slug", type: "slug" } },
    },
    notes: { id: "c_notes", previewUrl: "/show?type=notes&id={id}#{title}", fields: { title: { id: "f_title", type: "text" } } },
    blog: { id: "c_blog", previewUrl: "https://blog.example.com/{id}", fields: { title: { id: "f_title", type: "text" } } },
    tags: { id: "c_tags", fields: { name: { id: "f_name", type: "text" } } },
  },
  singletons: {
    home: { id: "s_home", previewUrl: "/", fields: { title: { id: "f_title", type: "text" } } },
    about: { id: "s_about", previewUrl: "/{title}", fields: { title: { id: "f_title", type: "text" } } },
  },
})

let cleanUps: (() => unknown)[] = []
afterEach(async () => {
  for (const cleanUp of cleanUps.reverse()) await cleanUp()
  cleanUps = []
})

async function setUp(publicUrl?: string) {
  const db = openDatabase(":memory:")
  cleanUps.push(() => db.close())
  const opened = await openApp(db, schema)
  const app = createApp({ ...opened.options, publicUrl })
  const origin = publicUrl ?? "http://localhost"
  const call = (method: string, path: string, body?: unknown, more: Call = {}) =>
    send(app, method, path, { cookie: opened.cookies.owner, origin, body, ...more })
  const site = (url: unknown) => call("PUT", "settings/preview", { url })
  const preview = async (body: unknown, more: Call = { cookie: opened.cookies.editor }) => (await call("POST", "preview", body, more)).body.data
  return { ...opened, app, call, site, preview }
}

test("the website address is kept as an origin, and null removes it", async () => {
  const { call, site } = await setUp()
  const get = async () => (await call("GET", "settings/preview")).body.data
  expect(await get()).toEqual({ url: null })
  for (const url of ["https://www.example.com", "https://www.example.com/", "https://WWW.example.com"])
    expect((await site(url)).body.data).toEqual({ url: "https://www.example.com" })
  expect(await get()).toEqual({ url: "https://www.example.com" })
  expect((await site("http://localhost:3000")).body.data).toEqual({ url: "http://localhost:3000" })
  expect((await site(null)).body.data).toEqual({ url: null })
})

test("a wrong website address is refused, and so is the admin's own", async () => {
  const { site, call } = await setUp("https://cms.example.com")
  for (const url of ["https://www.example.com/blog", "http://www.example.com", "ftp://www.example.com", "www.example.com", "", 5, undefined]) {
    const { status, body } = await site(url)
    expect([url, status, body.error.issues[0].path]).toEqual([url, 422, "url"])
  }
  for (const own of ["https://cms.example.com", "http://localhost"])
    expect((await site(own)).body.error.issues[0].message).toContain("address of the admin")
  expect((await call("PUT", "settings/preview", { url: null, extra: 1 })).status).toBe(422)
  expect((await call("PUT", "settings/preview", [])).status).toBe(422)
})

test("an entry's page has the saved draft's values and a key that reads drafts", async () => {
  const { store, site, preview, app } = await setUp()
  const { id } = await store.create("posts", { title: "Hi", slug: "old" })
  await store.publish("posts", id)
  await store.update("posts", id, { slug: "new" })
  expect(await preview({ type: "posts", id })).toEqual({ needs: "website" })
  await site("https://www.example.com")
  const url = new URL((await preview({ type: "posts", id })).url)
  expect(url.origin + url.pathname).toBe("https://www.example.com/posts/new")
  const token = url.searchParams.get("powcket-preview")!
  const drafts = await send(app, "POST", "content/posts/query", { token, body: { stage: "draft" } })
  expect(drafts.body.data).toMatchObject([{ title: "Hi", slug: "new" }])
})

test("a query and a place on the page are kept", async () => {
  const { store, site, preview } = await setUp()
  await site("https://www.example.com")
  const { id } = await store.create("notes", { title: "a&b" })
  const { url } = await preview({ type: "notes", id })
  expect(url).toMatch(new RegExp(`^https://www\\.example\\.com/show\\?type=notes&id=${id}&powcket-preview=powcket_preview_[\\w.-]+#a%26b$`))
})

test("a complete address needs no website address", async () => {
  const { store, preview } = await setUp()
  const { id } = await store.create("blog", {})
  expect((await preview({ type: "blog", id })).url).toMatch(new RegExp(`^https://blog\\.example\\.com/${id}\\?powcket-preview=`))
})

test("says what is missing", async () => {
  const { store, site, preview } = await setUp()
  await site("https://www.example.com")
  const post = await store.create("posts", {})
  expect(await preview({ type: "posts", id: post.id })).toEqual({ needs: "values", fields: ["slug"] })
  const tag = await store.create("tags", { name: "a" })
  expect(await preview({ type: "tags", id: tag.id })).toEqual({ needs: "page" })
})

test("a singleton has a page before it is first saved", async () => {
  const { store, site, preview } = await setUp()
  await site("https://www.example.com")
  expect((await preview({ type: "home" })).url).toMatch(/^https:\/\/www\.example\.com\/\?powcket-preview=/)
  expect(await preview({ type: "about" })).toEqual({ needs: "values", fields: ["title"] })
  await store.updateSingleton("about", { title: "us" })
  expect((await preview({ type: "about" })).url).toContain("https://www.example.com/us?")
})

test("what doesn't exist is not found, and tokens can't make previews", async () => {
  const { call, site, tokens } = await setUp()
  await site("https://www.example.com")
  for (const body of [{ type: "nope", id: "x" }, { type: "posts", id: "x" }, { type: "posts", id: "\0" }, { type: "posts" }, { type: 5 }, {}, null, "x"])
    expect([body, (await call("POST", "preview", body)).status]).toEqual([body, 404])
  expect((await call("POST", "preview", { type: "home" }, { token: tokens.write, cookie: undefined })).status).toBe(403)
})
