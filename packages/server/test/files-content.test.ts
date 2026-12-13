import { expect, test } from "vitest"
import type { Db } from "../src/db/open.ts"
import { FILES } from "../src/auth/tables.ts"
import { findUsage } from "../src/files/usage.ts"
import { openContentApp, send } from "./access.ts"
import { describeEachDb } from "./databases.ts"
import { failure } from "./failure.ts"
import { blog, blogSchema, insertFile } from "./fixtures.ts"

async function setUp(db: Db) {
  const opened = await openContentApp(db, blogSchema)
  for (const id of ["m1", "m2"]) await insertFile(db, id)
  const forget = (id: string) => db.kysely.deleteFrom(FILES).where("id", "=", id).execute()
  const call = (method: string, path: string, body?: unknown) => send(opened.app, method, path, { token: opened.tokens.write, body })
  return { ...opened, db, forget, call }
}
const full = (id: string, base = "") => ({
  id,
  url: `${base}/files/${id}/a-photo.png`,
  name: "A photo.png",
  type: "image/png",
  size: 12,
  width: 3,
  height: 2,
  alt: "A bike",
})

describeEachDb("files in content", (open) => {
  test("a media field refuses a file that doesn't exist, in entries and in blocks", async () => {
    const { store, call } = await setUp(await open())
    expect(await failure(store.create("posts", { cover: "nope" }))).toEqual({ code: "invalid", paths: ["cover"] })
    const body = [{ type: "quote" }, { type: "hero", image: { id: "nope" } }]
    expect(await failure(store.create("pages", { body }))).toEqual({ code: "invalid", paths: ["body.1.image"] })
    expect((await call("POST", "content/posts", { cover: "nope" })).body.error.issues).toEqual([{ path: "cover", message: 'there is no file "nope"' }])
    expect((await store.create("posts", { cover: { id: "m1" } })).cover).toEqual({ id: "m1" })
  })

  test("an entry that already holds a missing file can still be changed", async () => {
    const { store, forget } = await setUp(await open())
    const post = await store.create("posts", { title: "Hi", cover: "m1" })
    const page = await store.create("pages", { body: [{ type: "hero", id: "h", image: "m1" }] })
    await forget("m1")
    expect(await store.update("posts", post.id, { title: "Ho", cover: "m1" })).toMatchObject({ title: "Ho", cover: { id: "m1" } })
    await store.update("pages", page.id, { body: [{ type: "hero", id: "h", heading: "x", image: "m1" }] })
    await store.publish("posts", post.id)
  })

  test("include gives details in entries, nested relations, blocks and singletons", async () => {
    const { store } = await setUp(await open())
    const post = await store.create("posts", { title: "Hi", cover: "m1" })
    const ann = await store.create("authors", { name: "Ann", favourites: [post.id] })
    const page = await store.create("pages", { body: [{ type: "hero", image: "m1" }, { type: "quote", by: ann.id }, { type: "hero", image: "m2" }, { type: "hero" }] })
    await store.updateSingleton("siteSettings", { home: page.id })
    const base = "https://assets.example.com"
    const read = async (entity: string, include: object) => (await store.find(entity, { stage: "draft", include }, { filesBase: base }))[0]!

    expect((await read("posts", { cover: true })).cover).toEqual(full("m1", base))
    const author: any = await read("authors", { favourites: { include: { cover: true } } })
    expect(author.favourites[0].cover).toEqual(full("m1", base))
    const { body }: any = await read("pages", { body: true })
    expect([body[0].image, body[1].by.name, body[2].image, body[3].image]).toEqual([full("m1", base), "Ann", full("m2", base), null])
    const query = { stage: "draft", include: { home: { include: { body: true } } } }
    const settings: any = await store.getSingleton("siteSettings", query, { filesBase: base })
    expect(settings.home.body[0].image).toEqual(full("m1", base))

    const [plain] = await store.find("posts", { stage: "draft" })
    expect(plain!.cover).toEqual({ id: "m1" })
  })

  test("a deleted file is null when included", async () => {
    const { store, forget } = await setUp(await open())
    await store.create("posts", { cover: "m1" })
    await store.create("pages", { body: [{ type: "hero", image: "m1" }] })
    await forget("m1")
    expect((await store.find("posts", { stage: "draft", include: { cover: true } }))[0]!.cover).toBeNull()
    expect((await store.find("pages", { stage: "draft", include: { body: true } }))[0]!.body).toMatchObject([{ image: null }])
  })

  test("the API answers with a whole address", async () => {
    const { store, app, tokens } = await setUp(await open())
    const post = await store.create("posts", { title: "Hi", cover: "m1" })
    await store.publish("posts", post.id)
    const q = encodeURIComponent(JSON.stringify({ include: { cover: true } }))
    const { body } = await send(app, "GET", `content/posts?q=${q}`, { token: tokens.read })
    expect(body.data[0].cover).toEqual(full("m1", "http://localhost"))
  })

  test("usage lists every entry once, and says if its published version uses the file", async () => {
    const { store, db } = await setUp(await open())
    const draft = await store.create("posts", { title: "Draft", cover: "m1" })
    const dropped = await store.create("posts", { title: "Dropped", cover: "m1" })
    await store.publish("posts", dropped.id)
    await store.update("posts", dropped.id, { cover: null })
    const page = await store.create("pages", { title: "Page", body: [{ type: "hero", heading: "x", image: "m1" }, { type: "hero", heading: "y", image: "m1" }] })
    await store.publish("pages", page.id)
    // Only text that looks like the id, so it isn't a use.
    await store.create("pages", { title: "Mention", body: [{ type: "quote", text: 'm1 "m1"' }, { type: "quote", text: "m1" }] })
    const usage = await findUsage(db, blog, "m1")
    expect(usage).toHaveLength(3)
    expect(usage).toEqual(
      expect.arrayContaining([
        { entity: "posts", kind: "collection", id: draft.id, title: "Draft", published: false },
        { entity: "posts", kind: "collection", id: dropped.id, title: "Dropped", published: true },
        { entity: "pages", kind: "collection", id: page.id, title: "Page", published: true },
      ]),
    )
    expect(await findUsage(db, blog, "m2")).toEqual([])
  })

  test("deleting a used file needs force", async () => {
    const { store, call } = await setUp(await open())
    const post = await store.create("posts", { title: "Hi", cover: "m1" })
    const usage = [{ entity: "posts", kind: "collection", id: post.id, title: "Hi", published: false }]
    expect((await call("GET", "files/m1")).body.data.usage).toEqual(usage)
    const refused = await call("DELETE", "files/m1")
    expect([refused.status, refused.body.error]).toMatchObject([409, { code: "in_use", usage }])
    expect((await call("GET", "files/m1")).status).toBe(200)
    expect((await call("DELETE", "files/m1?force=true")).status).toBe(200)
    expect((await call("GET", "files/m1")).status).toBe(404)
    expect((await call("DELETE", "files/m2")).status).toBe(200)
  })

  test("included files count towards the limit", async () => {
    const { store } = await setUp(await open())
    const body = Array.from({ length: 4001 }, () => ({ type: "hero", image: "m1" }))
    for (let n = 0; n < 5; n++) await store.create("pages", { body })
    expect(await failure(store.find("pages", { stage: "draft", include: { body: true } }))).toEqual({ code: "bad_query", paths: ["include"] })
    expect(await store.find("pages", { stage: "draft", include: { body: true }, limit: 4 })).toHaveLength(4)
  })
})
