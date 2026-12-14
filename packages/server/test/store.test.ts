import { parseSchema, type ParsedSchema } from "@powcket/schema/validate"
import { expect, test } from "vitest"
import { createAuth } from "../src/auth/auth.ts"
import { createAuthTables } from "../src/auth/tables.ts"
import { createStore, type BatchItem, type Store } from "../src/content/store.ts"
import type { Db } from "../src/db/open.ts"
import { createTables, describeEachDb, type OpenDb } from "./databases.ts"
import { failure } from "./failure.ts"
import { blog, blogSchema, insertFile } from "./fixtures.ts"

async function setUp(open: OpenDb, schema: ParsedSchema = blog) {
  const db = await open()
  await createTables(db, schema)
  return { db, store: createStore(db, schema) }
}

async function setUpWithAccounts(open: OpenDb) {
  const set = await setUp(open)
  await createAuthTables(set.db)
  const auth = createAuth(set.db)
  const code = (await auth.createSetupCode())!
  const { user } = await auth.join({ code, email: "a@example.com", name: "Aisyah", password: "long password" })
  return { ...set, auth, user }
}

const rawRow = (db: Db, table: string, id: string, stage: string): Promise<any> =>
  db.kysely.selectFrom(table).selectAll().where("id", "=", id).where("stage", "=", stage).executeTakeFirst()

describeEachDb("store", (open) => {
  test("returns the version, which goes up on each change and is copied on publish", async () => {
    const { store } = await setUp(open)
    const created = await store.create("posts", { title: "A" })
    expect(created.version).toBe(1)
    expect((await store.update("posts", created.id, { title: "B" })).version).toBe(2)
    expect((await store.publish("posts", created.id)).version).toBe(2)
  })

  test("creates a draft and returns normalised values", async () => {
    const { store } = await setUp(open)
    const ann = await store.create("authors", { name: "Ann" })
    const red = await store.create("tags", { name: "red" })
    const blue = await store.create("tags", { name: "blue" })
    const post = await store.create("posts", {
      title: "Hi",
      rating: 4.5,
      featured: false,
      day: "2026-01-02",
      text: { type: "doc", content: [] },
      extra: "a string",
      author: ann.id,
      tags: [blue.id, { id: red.id }],
    })
    expect(post).toEqual({
      id: expect.any(String),
      version: 1,
      createdAt: expect.stringMatching(/Z$/),
      updatedAt: post.createdAt,
      publishedAt: null,
      updatedBy: null,
      publishedVersion: null,
      title: "Hi",
      slug: "hi",
      kind: null,
      rating: 4.5,
      featured: false,
      day: "2026-01-02T00:00:00.000Z",
      text: { type: "doc", content: [] },
      extra: "a string",
      cover: null,
      author: { id: ann.id },
      tags: [{ id: blue.id }, { id: red.id }],
    })
  })

  test("update changes only the given fields", async () => {
    const { db, store } = await setUp(open)
    const tag = await store.create("tags", { name: "red" })
    const post = await store.create("posts", { title: "Hi", rating: 1, tags: [tag.id] })
    const renamed = await store.update("posts", post.id, { title: "Hello" })
    expect(renamed).toMatchObject({ title: "Hello", slug: "hi", rating: 1, tags: [{ id: tag.id }] })
    const cleared = await store.update("posts", post.id, { rating: null, tags: [] })
    expect(cleared).toMatchObject({ title: "Hello", rating: null, tags: [] })
    expect((await rawRow(db, "posts", post.id, "draft")).version).toBe(3)
  })

  test("rejects unknown fields", async () => {
    const { store } = await setUp(open)
    expect(await failure(store.create("posts", { titel: "x" }))).toEqual({ code: "invalid", paths: ["titel"] })
  })

  test("rejects a reference to a missing entry", async () => {
    const { store } = await setUp(open)
    expect(await failure(store.create("posts", { author: "nope", tags: ["nope"] }))).toEqual({
      code: "invalid",
      paths: ["author", "tags.0"],
    })
    const body = [{ type: "hero" }, { type: "quote", by: "nope", related: ["nope"] }]
    expect(await failure(store.create("pages", { body }))).toEqual({
      code: "invalid",
      paths: ["body.1.by", "body.1.related.0"],
    })
  })

  test("a deleted target doesn't block other edits", async () => {
    const { store } = await setUp(open)
    const ann = await store.create("authors", { name: "Ann" })
    const red = await store.create("tags", { name: "red" })
    const quote = { type: "quote", id: "q", text: "Nice", by: ann.id }
    const page = await store.create("pages", { body: [{ type: "hero", id: "h", heading: "Old" }, quote] })
    const post = await store.create("posts", { title: "Hi", author: ann.id, tags: [red.id] })
    await store.delete("authors", ann.id)
    await store.delete("tags", red.id)
    const updated = await store.update("pages", page.id, { body: [{ type: "hero", id: "h", heading: "New" }, quote] })
    expect(updated.body).toMatchObject([{ heading: "New" }, { by: { id: ann.id } }])
    const same = await store.update("posts", post.id, { title: "Yo", author: post.author, tags: post.tags })
    expect(same).toMatchObject({ title: "Yo", author: { id: ann.id }, tags: [{ id: red.id }] })
  })

  test("a deleted target can't be added to another entry", async () => {
    const { store } = await setUp(open)
    const ann = await store.create("authors", { name: "Ann" })
    await store.create("posts", { title: "Hi", author: ann.id })
    const other = await store.create("posts", { title: "Other" })
    await store.delete("authors", ann.id)
    const update = store.update("posts", other.id, { author: ann.id })
    expect(await failure(update)).toEqual({ code: "invalid", paths: ["author"] })
  })

  test("generates slugs", async () => {
    const { store } = await setUp(open)
    const slugFor = async (data: object) => (await store.create("posts", data)).slug
    expect(await slugFor({ title: "Hi" })).toBe("hi")
    expect(await slugFor({ title: "Hi" })).toBe("hi-2")
    expect(await slugFor({ title: "Hi", slug: null })).toBe("hi-3")
    expect(await slugFor({ title: "Hi", slug: "custom" })).toBe("custom")
    const emoji = await store.create("posts", { title: "🎉" })
    expect(emoji.slug).toBe(emoji.id.slice(0, 8))
    const untitled = await store.create("posts", {})
    expect(untitled.slug).toBe(untitled.id.slice(0, 8))
  })

  test("generated slugs stay valid when the title is very long", async () => {
    const { store } = await setUp(open)
    const title = "a".repeat(200)
    await store.create("posts", { title })
    const second = await store.create("posts", { title })
    expect(second.slug).toMatch(/^a+-2$/)
    await store.update("posts", second.id, { slug: second.slug })
  })

  test("entries created at the same time get different slugs", async () => {
    const { store } = await setUp(open)
    const posts = await Promise.all(Array.from({ length: 5 }, () => store.create("posts", { title: "Same" })))
    expect(new Set(posts.map((post) => post.slug)).size).toBe(5)
  })

  test("a duplicate in a unique field is a conflict that names the field", async () => {
    const { store } = await setUp(open)
    await store.create("posts", { slug: "x" })
    const other = await store.create("posts", { slug: "y" })
    expect(await failure(store.create("posts", { slug: "x" }))).toEqual({ code: "conflict", paths: ["slug"] })
    expect(await failure(store.update("posts", other.id, { slug: "x" }))).toEqual({ code: "conflict", paths: ["slug"] })
    await store.create("tags", { name: "red" })
    expect(await failure(store.create("tags", { name: "red" }))).toEqual({ code: "conflict", paths: ["name"] })
  })

  test("a very long value in a unique field is rejected on both databases", async () => {
    const { store } = await setUp(open)
    // Varied characters, because Postgres compresses repeated ones and would accept them.
    const name = Array.from({ length: 9000 }, (_, n) => String.fromCodePoint(0x4e00 + ((n * 7919) % 20000))).join("")
    expect(await failure(store.create("tags", { name }))).toEqual({ code: "invalid", paths: ["name"] })
  })

  test("publish requires required fields", async () => {
    const { db, store } = await setUp(open)
    const post = await store.create("posts", {})
    expect(await failure(store.publish("posts", post.id))).toEqual({ code: "invalid", paths: ["title"] })
    expect(await rawRow(db, "posts", post.id, "published")).toBeUndefined()
    const page = await store.create("pages", { body: [{ type: "hero" }] })
    expect(await failure(store.publish("pages", page.id))).toEqual({ code: "invalid", paths: ["body.0.heading"] })
  })

  test("editing a published entry leaves the published one alone", async () => {
    const { db, store } = await setUp(open)
    const red = await store.create("tags", { name: "red" })
    const blue = await store.create("tags", { name: "blue" })
    const post = await store.create("posts", { title: "One", featured: true, tags: [red.id] })
    const published = await store.publish("posts", post.id)
    expect(published).toMatchObject({ title: "One", featured: true, tags: [{ id: red.id }] })
    await store.update("posts", post.id, { title: "Two", tags: [blue.id] })
    expect((await rawRow(db, "posts", post.id, "published")).title).toBe("One")
    const links = await db.kysely.selectFrom("posts__tags").selectAll().where("stage", "=", "published").execute()
    expect(links.map((link) => link.target_id)).toEqual([red.id])
    expect(await store.publish("posts", post.id)).toMatchObject({ title: "Two", tags: [{ id: blue.id }] })
  })

  test("republishing keeps publishedAt and copies the version", async () => {
    const { db, store } = await setUp(open)
    const post = await store.create("posts", { title: "One" })
    const first = await store.publish("posts", post.id)
    expect(first.publishedAt).toEqual(expect.any(String))
    await new Promise((resolve) => setTimeout(resolve, 5))
    const draft = await store.update("posts", post.id, { title: "Two" })
    expect(draft.publishedAt).toBe(first.publishedAt)
    expect((await store.publish("posts", post.id)).publishedAt).toBe(first.publishedAt)
    expect((await rawRow(db, "posts", post.id, "published")).version).toBe(2)
  })

  test("unpublish is safe to repeat", async () => {
    const { db, store } = await setUp(open)
    const tag = await store.create("tags", { name: "red" })
    const post = await store.create("posts", { title: "One", tags: [tag.id] })
    await store.publish("posts", post.id)
    expect(await store.unpublish("posts", post.id)).toMatchObject({ title: "One", publishedAt: null })
    expect(await store.unpublish("posts", post.id)).toMatchObject({ title: "One", tags: [{ id: tag.id }] })
    expect(await rawRow(db, "posts", post.id, "published")).toBeUndefined()
    expect(await db.kysely.selectFrom("posts__tags").select("stage").execute()).toEqual([{ stage: "draft" }])
  })

  test("publishing a slug that is still live elsewhere is a conflict", async () => {
    const { db, store } = await setUp(open)
    const a = await store.create("posts", { title: "A", slug: "x" })
    await store.publish("posts", a.id)
    await store.update("posts", a.id, { slug: "y" })
    const b = await store.create("posts", { title: "B", slug: "x" })
    expect(await failure(store.publish("posts", b.id))).toEqual({ code: "conflict", paths: ["slug"] })
    expect((await rawRow(db, "posts", a.id, "published")).slug).toBe("x")
    expect((await rawRow(db, "posts", b.id, "draft")).publishedAt).toBeNull()
  })

  test("blocks are stored by id and returned by name", async () => {
    const { db, store } = await setUp(open)
    const ann = await store.create("authors", { name: "Ann" })
    const page = await store.create("pages", {
      body: [
        { type: "hero", id: "h1", heading: "Welcome" },
        { type: "quote", id: "q1", text: "Nice", by: ann.id },
      ],
    })
    expect(page.body).toEqual([
      { id: "h1", type: "hero", heading: "Welcome", image: null },
      { id: "q1", type: "quote", text: "Nice", by: { id: ann.id }, related: [] },
    ])
    const raw: string = (await rawRow(db, "pages", page.id, "draft")).body
    expect(raw).toContain('"b_hero"')
    expect(raw).toContain('"f_head"')
    expect(raw).not.toMatch(/"hero"|"heading"/)
  })

  test("blocks and fields removed from the schema are skipped on read", async () => {
    const { db, store } = await setUp(open)
    await insertFile(db, "m1")
    const page = await store.create("pages", {
      body: [
        { type: "quote", text: "Bye" },
        { type: "hero", id: "h1", heading: "Hi", image: "m1" },
      ],
    })
    const smaller: any = structuredClone(blogSchema)
    delete smaller.blocks.quote
    delete smaller.blocks.hero.fields.image
    smaller.collections.pages.fields.body.allow = ["hero"]
    const later = createStore(db, parseSchema(smaller))
    const read = await later.update("pages", page.id, { title: "x" })
    expect(read.body).toEqual([{ id: "h1", type: "hero", heading: "Hi" }])
  })

  test("a failed write changes nothing", async () => {
    const { db, store } = await setUp(open)
    const tag = await store.create("tags", { name: "red" })
    const post = await store.create("posts", { title: "One", slug: "one", tags: [tag.id] })
    await store.create("posts", { slug: "taken" })
    await failure(store.update("posts", post.id, { title: "Two", author: "nope", tags: [] }))
    await failure(store.update("posts", post.id, { title: "Two", slug: "taken", tags: [] }))
    expect((await rawRow(db, "posts", post.id, "draft")).title).toBe("One")
    expect(await db.kysely.selectFrom("posts__tags").selectAll().execute()).toHaveLength(1)
  })

  test("delete removes both stages and the entry's own links", async () => {
    const { db, store } = await setUp(open)
    const tag = await store.create("tags", { name: "red" })
    const post = await store.create("posts", { title: "One", tags: [tag.id] })
    await store.publish("posts", post.id)
    await store.delete("posts", post.id)
    expect(await db.kysely.selectFrom("posts").select("id").execute()).toEqual([])
    expect(await db.kysely.selectFrom("posts__tags").select("stage").execute()).toEqual([])
  })

  test("missing entries and collections are not found", async () => {
    const { store } = await setUp(open)
    const notFound = { code: "not_found", paths: [] }
    expect(await failure(store.update("posts", "nope", { title: "x" }))).toEqual(notFound)
    expect(await failure(store.publish("posts", "nope"))).toEqual(notFound)
    expect(await failure(store.unpublish("posts", "nope"))).toEqual(notFound)
    expect(await failure(store.delete("posts", "nope"))).toEqual(notFound)
    for (const name of ["nope", "__proto__", "siteSettings"])
      expect(await failure(store.create(name, {}))).toEqual(notFound)
    expect(await failure(store.updateSingleton("posts", {}))).toEqual(notFound)
  })

  test("updateSingleton creates, then updates", async () => {
    const { db, store } = await setUp(open)
    const first = await store.updateSingleton("siteSettings", { name: "Bakery" })
    expect(first).toMatchObject({ name: "Bakery", home: null })
    const page = await store.create("pages", {})
    const updated = await store.updateSingleton("siteSettings", { home: page.id })
    expect(updated).toMatchObject({ name: "Bakery", home: { id: page.id } })
    expect(await db.kysely.selectFrom("siteSettings").select("version").execute()).toEqual([{ version: 2 }])
  })

  test("a rejected first update doesn't create the singleton", async () => {
    const { db, store } = await setUp(open)
    await failure(store.updateSingleton("siteSettings", { home: "nope" }))
    expect(await db.kysely.selectFrom("siteSettings").selectAll().execute()).toEqual([])
  })

  test("refuses a save based on an old version and writes nothing", async () => {
    const { store } = await setUp(open)
    const { id } = await store.create("posts", { title: "A" })
    await store.update("posts", id, { title: "B" }, { version: 1 })
    const error = await store.update("posts", id, { title: "C" }, { version: 1 }).catch((e) => e)
    expect(error).toMatchObject({ code: "stale", status: 409, extra: { version: 2, updatedBy: null } })
    expect(error.message).toBe("Someone else saved this entry since version 1")
    expect((await store.find("posts", { stage: "draft" }))[0]!.title).toBe("B")
  })

  test("checks the version before the values", async () => {
    const { store } = await setUp(open)
    const { id } = await store.create("posts", { title: "A" })
    const error = await store.update("posts", id, { nope: 1 }, { version: 5 }).catch((e) => e)
    expect(error).toMatchObject({ code: "stale", extra: { version: 1 } })
  })

  test("refuses to publish a version that isn't the latest draft", async () => {
    const { store } = await setUp(open)
    const { id } = await store.create("posts", { title: "A" })
    await store.update("posts", id, { title: "B" })
    const error = await store.publish("posts", id, { version: 1 }).catch((e) => e)
    expect(error).toMatchObject({ code: "stale", status: 409, extra: { version: 2 } })
    expect(await store.find("posts", {})).toEqual([])
    expect((await store.publish("posts", id, { version: 2 })).title).toBe("B")
  })

  test("accepts version 0 for a singleton that has no draft yet", async () => {
    const { store } = await setUp(open)
    expect((await store.updateSingleton("siteSettings", { name: "X" }, { version: 0 })).version).toBe(1)
  })

  test("refuses a singleton save based on an old version, and creates nothing", async () => {
    const { db, store } = await setUp(open)
    const error = await store.updateSingleton("siteSettings", { name: "X" }, { version: 3 }).catch((e) => e)
    expect(error).toMatchObject({ code: "stale", extra: { version: 0 } })
    expect(await db.kysely.selectFrom("siteSettings").selectAll().execute()).toEqual([])
  })

  test("records who saved and names them in draft answers", async () => {
    const { store, user } = await setUpWithAccounts(open)
    const by = { kind: "user", id: user.id } as const
    const created = await store.create("posts", { title: "A" }, { by })
    expect(created.updatedBy).toEqual({ kind: "user", name: "Aisyah" })
    expect((await store.find("posts", { stage: "draft" }))[0]!.updatedBy).toEqual({ kind: "user", name: "Aisyah" })
    expect(await store.find("posts", {})).toEqual([])
    const published = await store.publish("posts", created.id, { by })
    expect(published).not.toHaveProperty("updatedBy")
    expect((await store.find("posts", {}))[0]).not.toHaveProperty("updatedBy")
    expect((await store.update("posts", created.id, { title: "B" })).updatedBy).toBeNull()
    const single = await store.updateSingleton("siteSettings", { name: "X" }, { by })
    expect(single.updatedBy).toEqual({ kind: "user", name: "Aisyah" })
    expect((await store.getSingleton("siteSettings", { stage: "draft" }))!.updatedBy).toEqual(single.updatedBy)
    expect((await store.unpublish("posts", created.id, { by })).updatedBy).toEqual(single.updatedBy)
  })

  const draftOf = async (store: Store, id: string) =>
    (await store.find("posts", { stage: "draft", where: { id } }))[0]!

  test("reports the published version on drafts", async () => {
    const { store } = await setUp(open)
    const { id } = await store.create("posts", { title: "A" })
    expect((await draftOf(store, id)).publishedVersion).toBeNull()
    expect((await store.publish("posts", id)).publishedVersion).toBeUndefined()
    expect((await draftOf(store, id)).publishedVersion).toBe(1)
    const updated = await store.update("posts", id, { title: "B" })
    expect(updated).toMatchObject({ version: 2, publishedVersion: 1 })
    expect(await draftOf(store, id)).toMatchObject({ version: 2, publishedVersion: 1 })
    expect((await store.unpublish("posts", id)).publishedVersion).toBeNull()
    expect((await store.find("posts", { stage: "draft" }))[0]!.publishedVersion).toBeNull()
    expect(await store.find("posts", {})).toEqual([])
  })

  test("reports the published version of a singleton draft", async () => {
    const { store } = await setUp(open)
    expect((await store.updateSingleton("siteSettings", { name: "X" })).publishedVersion).toBeNull()
    await store.publish("siteSettings", "singleton")
    expect((await store.getSingleton("siteSettings", { stage: "draft" }))!.publishedVersion).toBe(1)
    expect(await store.getSingleton("siteSettings", {})).not.toHaveProperty("publishedVersion")
  })

  test.each([
    ["unpublished", ["draft only", "unpublished again"]],
    ["published", ["live"]],
    ["changed", ["edited"]],
  ])("filters drafts by status %s, and counts agree", async (status, titles) => {
    const { store } = await setUp(open)
    await store.create("posts", { title: "draft only" })
    const live = await store.create("posts", { title: "live" })
    await store.publish("posts", live.id)
    const edited = await store.create("posts", { title: "edited" })
    await store.publish("posts", edited.id)
    await store.update("posts", edited.id, { title: "edited" })
    const gone = await store.create("posts", { title: "unpublished again" })
    await store.publish("posts", gone.id)
    await store.unpublish("posts", gone.id)
    const query = { stage: "draft", status }
    expect((await store.find("posts", query)).map((entry) => entry.title).sort()).toEqual([...titles].sort())
    expect(await store.count("posts", query)).toBe(titles.length)
    expect(await store.count("posts", { ...query, limit: 1 })).toBe(titles.length)
    expect(await store.count("posts", { stage: "draft" })).toBe(4)
  })

  test("combines status with where", async () => {
    const { store } = await setUp(open)
    const a = await store.create("posts", { title: "A" })
    await store.create("posts", { title: "B" })
    await store.publish("posts", a.id)
    const query = { stage: "draft", status: "unpublished", where: { title: "A" } }
    expect(await store.find("posts", query)).toEqual([])
    expect(await store.count("posts", query)).toBe(0)
    expect(await store.count("posts", { ...query, status: "published" })).toBe(1)
  })

  test("names a removed user or token as null", async () => {
    const { auth, store } = await setUpWithAccounts(open)
    const { token } = await auth.createToken({ name: "site", scope: "write" })
    const code = (await auth.createInvite("editor")).code
    const { user } = await auth.join({ code, email: "b@example.com", name: "Budi", password: "long password" })
    const { id } = await store.create("posts", { title: "A" }, { by: { kind: "user", id: user.id } })
    const other = await store.create("posts", { title: "B" }, { by: { kind: "token", id: token.id } })
    expect((await store.find("posts", { stage: "draft", where: { id: other.id } }))[0]!.updatedBy).toEqual({
      kind: "token",
      name: "site",
    })
    await auth.removeUser(user.id)
    await auth.removeToken(token.id)
    const entries = await store.find("posts", { stage: "draft" })
    expect(entries.map((entry) => entry.updatedBy)).toEqual([null, null])
    expect(entries.map((entry) => entry.id).sort()).toEqual([id, other.id].sort())
  })

  test("puts who saved into stale answers", async () => {
    const { auth, store } = await setUpWithAccounts(open)
    const { token } = await auth.createToken({ name: "site", scope: "write" })
    const { id } = await store.create("posts", { title: "A" })
    await store.update("posts", id, { title: "B" }, { by: { kind: "token", id: token.id } })
    const error = await store.update("posts", id, { title: "C" }, { version: 1 }).catch((e) => e)
    expect(error.extra).toEqual({ version: 2, updatedBy: { kind: "token", name: "site" } })
  })

  /** A store that keeps the events it records, and items for `batch`. */
  async function setUpBatch() {
    const { db } = await setUp(open)
    const events: string[] = []
    const store = createStore(db, blog, { record: async (_trx, event) => void events.push(event.event) })
    const item = (id: string, action: BatchItem["action"] = "publish", type = "posts"): BatchItem => ({ entity: blog.entities.get(type)!, id, action })
    const apply = (...items: BatchItem[]) => store.batch((batch) => batch.apply(items, null))
    const live = async (id: string) => (await rawRow(db, "posts", id, "published"))?.slug
    return { db, store, events, item, apply, live }
  }

  test("a batch publishes and unpublishes together, with one event each", async () => {
    const { store, events, item, apply, live } = await setUpBatch()
    const [a, b, c] = [await store.create("posts", { title: "A" }), await store.create("posts", { title: "B" }), await store.create("posts", { title: "C" })]
    await store.publish("posts", c.id)
    events.length = 0
    await apply(item(a.id), item(b.id), item(c.id, "unpublish"))
    expect([await live(a.id), await live(b.id), await live(c.id)]).toEqual(["a", "b", undefined])
    expect(events.sort()).toEqual(["entry.published", "entry.published", "entry.unpublished"])
    expect((await store.find("posts", { stage: "draft", where: { id: c.id } }))[0]!.publishedAt).toBeNull()
  })

  test("a batch writes nothing when any write fails", async () => {
    const { store, item, apply, live } = await setUpBatch()
    const taken = await store.create("posts", { title: "Taken" })
    await store.publish("posts", taken.id)
    await store.update("posts", taken.id, { slug: "moved" })
    const fine = await store.create("posts", { title: "Fine" })
    const clash = await store.create("posts", { title: "Clash", slug: "taken" })
    expect(await failure(apply(item(fine.id), item(clash.id)))).toEqual({ code: "conflict", paths: ["slug"] })
    await expect(apply(item(fine.id), item(clash.id))).rejects.toMatchObject({ extra: { type: "posts", id: clash.id } })
    expect(await live(fine.id)).toBeUndefined()
  })

  test("entries in a batch can swap slugs", async () => {
    const { store, item, apply, live } = await setUpBatch()
    const [a, b] = [await store.create("posts", { title: "A" }), await store.create("posts", { title: "B" })]
    await apply(item(a.id), item(b.id))
    await store.update("posts", a.id, { slug: "free" })
    await store.update("posts", b.id, { slug: "a" })
    await store.update("posts", a.id, { slug: "b" })
    await apply(item(a.id), item(b.id))
    expect([await live(a.id), await live(b.id)]).toEqual(["b", "a"])
  })

  test("check reports what would stop publishing, and changes nothing", async () => {
    const { store, events, item, live } = await setUpBatch()
    const untitled = await store.create("posts", {})
    const done = await store.create("posts", { title: "Done" })
    await store.publish("posts", done.id)
    events.length = 0
    const check = (each: BatchItem) => store.batch((batch) => batch.check(each))
    expect(await check(item(untitled.id))).toEqual({
      gone: false, issues: [{ path: "title", message: expect.any(String) }], version: 1, live: false, unchanged: false, title: null,
    })
    expect(await check(item("nope"))).toEqual({ gone: true })
    expect(await check(item(done.id))).toEqual({ gone: false, issues: [], version: 1, live: true, unchanged: true, title: "Done" })
    // An entry without its required values can still be taken down.
    expect(await check(item(done.id, "unpublish"))).toMatchObject({ issues: [], unchanged: false })
    expect(await check(item(untitled.id, "unpublish"))).toMatchObject({ issues: [], unchanged: true })
    expect([events, await live(untitled.id), await live(done.id)]).toEqual([[], undefined, "done"])
  })

  test("apply skips unchanged items and records nothing for them", async () => {
    const { store, events, item, apply } = await setUpBatch()
    const done = await store.create("posts", { title: "Done" })
    const draft = await store.create("posts", { title: "Draft" })
    await store.publish("posts", done.id)
    events.length = 0
    await apply(item(done.id), item(draft.id, "unpublish"))
    expect(events).toEqual([])
  })

  test("publishing, unpublishing or deleting one entry calls leaveRelease in its transaction", async () => {
    const { db, store, item, apply, live } = await setUpBatch()
    const post = await store.create("posts", { title: "A" })
    const left: string[] = []
    const noting = createStore(db, blog, { leaveRelease: async (_trx, entity, id) => void left.push(`${entity.name}/${id}`) })
    await noting.publish("posts", post.id)
    await noting.unpublish("posts", post.id)
    expect(left).toEqual([`posts/${post.id}`, `posts/${post.id}`])
    await noting.batch((batch) => batch.apply([item(post.id)], null))
    expect(left).toHaveLength(2)
    await apply(item(post.id, "unpublish"))

    const refusing = createStore(db, blog, { leaveRelease: () => Promise.reject(new Error("no")) })
    await expect(refusing.publish("posts", post.id)).rejects.toThrow("no")
    expect(await live(post.id)).toBeUndefined()
    await expect(refusing.delete("posts", post.id)).rejects.toThrow("no")
    expect(await store.count("posts", { stage: "draft" })).toBe(1)
  })
})
