import type { SchemaDef } from "@powcket/schema"
import { parseSchema } from "@powcket/schema/validate"
import { expect, test } from "vitest"
import { createStore, type Store } from "../src/content/store.ts"
import type { Db } from "../src/db/open.ts"
import { applySchema, MigrationError } from "../src/migrate/apply.ts"
import { executeMigration } from "../src/migrate/execute.ts"
import { planMigration, type MigrationPlan } from "../src/migrate/plan.ts"
import { columnNames, createTables, describeEachDb, dump, type OpenDb } from "./databases.ts"
import { failure } from "./failure.ts"
import { blogSchema } from "./fixtures.ts"

const base = {
  collections: {
    authors: { id: "c_authors", fields: { name: { id: "f_name", type: "text" } } },
    tags: { id: "c_tags", fields: { name: { id: "f_name", type: "text", unique: true } } },
    posts: {
      id: "c_posts",
      fields: {
        title: { id: "f_title", type: "text" },
        note: { id: "f_note", type: "text" },
        slug: { id: "f_slug", type: "slug" },
        kind: { id: "f_kind", type: "select", options: ["a", "b"] },
        rating: { id: "f_rating", type: "number" },
        live: { id: "f_live", type: "boolean" },
        day: { id: "f_day", type: "date" },
        text: { id: "f_text", type: "richtext" },
        author: { id: "f_author", type: "relation", to: "authors" },
        tags: { id: "f_tags", type: "relation", to: "tags", many: true },
        body: { id: "f_body", type: "blocks", allow: ["hero", "quote"] },
      },
    },
  },
  singletons: { site: { id: "s_site", fields: { name: { id: "f_name", type: "text" } } } },
  blocks: {
    hero: { id: "b_hero", fields: { heading: { id: "f_head", type: "text" }, size: { id: "f_size", type: "select", options: ["s", "l"] } } },
    quote: { id: "b_quote", fields: { by: { id: "f_by", type: "relation", to: "authors", many: true } } },
  },
}
type Edit = (schema: any, posts: any) => void

async function setUp(open: OpenDb) {
  const db = await open()
  await createTables(db, parseSchema(base))
  return { db, store: createStore(db, parseSchema(base)) }
}

const edited = (edit: Edit): SchemaDef => {
  const schema = structuredClone(base)
  edit(schema, schema.collections.posts.fields)
  return JSON.parse(JSON.stringify(schema)) // drops settings the edit set to undefined
}

/** Plans and runs a migration from the base schema, and returns a store that uses the new one. */
async function migrate(db: Db, edit: Edit): Promise<{ store: Store; plan: MigrationPlan }> {
  const [from, to] = [parseSchema(base), parseSchema(edited(edit))]
  const plan = await db.kysely.transaction().execute(async (trx) => {
    const plan = await planMigration(trx, from, to)
    await executeMigration(trx, db.kind, from, to)
    return plan
  })
  return { store: createStore(db, to), plan }
}

const planFor = (db: Db, edit: Edit) => planMigration(db.kysely, parseSchema(base), parseSchema(edited(edit)))

function rename(object: any, from: string, to: string) {
  object[to] = object[from]
  delete object[from]
}

async function publishNew(store: Store, entity: string, data: object): Promise<string> {
  const { id } = await store.create(entity, data)
  await store.publish(entity, id)
  return id
}

/** One published post with a value in every field, whose draft has a different title. */
async function seed(store: Store) {
  const ann = await publishNew(store, "authors", { name: "Ann" })
  const bob = await publishNew(store, "authors", { name: "Bob" })
  const red = await publishNew(store, "tags", { name: "red" })
  const blue = await publishNew(store, "tags", { name: "blue" })
  const post = await publishNew(store, "posts", {
    title: "One",
    note: "Note",
    slug: "one",
    kind: "a",
    rating: 4.5,
    live: true,
    day: "2026-01-02",
    text: { type: "doc" },
    author: ann,
    tags: [red, blue],
    body: [
      { type: "hero", id: "h", heading: "Hi", size: "l" },
      { type: "quote", id: "q", by: [ann, bob] },
    ],
  })
  await store.update("posts", post, { title: "Two" })
  await store.updateSingleton("site", { name: "Bakery" })
  return { ann, bob, red, blue, post }
}

const both = async (store: Store, entity: string, id: string) => {
  const [published] = await store.find(entity, { where: { id } })
  const [draft] = await store.find(entity, { where: { id }, stage: "draft" })
  return [published, draft] as [any, any]
}

describeEachDb("migrate", (open) => {
  test("adds collections, singletons, fields and links", async () => {
    const { db, store: old } = await setUp(open)
    const { post, ann } = await seed(old)
    const { store, plan } = await migrate(db, (s, posts) => {
      s.collections.events = { id: "c_events", fields: { name: { id: "f_name", type: "text", unique: true } } }
      s.singletons.menu = { id: "s_menu", fields: {} }
      posts.age = { id: "f_age", type: "number" }
      posts.code = { id: "f_code", type: "text", unique: true }
      posts.editors = { id: "f_editors", type: "relation", to: "authors", many: true }
    })
    expect(plan).toMatchObject({ losses: [], blocked: [], warnings: [] })
    expect(plan.changes).toHaveLength(5)
    const [published] = await both(store, "posts", post)
    expect(published).toMatchObject({ title: "One", age: null, code: null, editors: [] })
    const updated = await store.update("posts", post, { age: 3, code: "x", editors: [ann] })
    expect(updated).toMatchObject({ age: 3, code: "x", editors: [{ id: ann }] })
    expect((await failure(store.create("posts", { code: "x" }))).code).toBe("conflict")
    await store.create("events", { name: "e" })
    await store.updateSingleton("menu", {})
  })

  test("renames keep content everywhere", async () => {
    const { db, store: old } = await setUp(open)
    const { post, red, ann } = await seed(old)
    const { store, plan } = await migrate(db, (s, posts) => {
      rename(posts, "title", "headline")
      rename(posts, "slug", "path")
      rename(posts, "tags", "labels")
      rename(posts, "body", "content")
      rename(s.collections, "posts", "articles")
      rename(s.collections, "authors", "people")
      rename(s.singletons, "site", "settings")
      rename(s.blocks, "hero", "banner")
      rename(s.blocks.banner.fields, "heading", "headline")
      posts.author.to = "people"
      posts.content.allow = ["banner", "quote"]
      s.blocks.quote.fields.by.to = "people"
    })
    expect(plan.losses).toEqual([])
    const [published, draft] = await both(store, "articles", post)
    expect(published).toMatchObject({ headline: "One", path: "one", author: { id: ann } })
    expect(published.labels[0]).toEqual({ id: red })
    expect(published.content[0]).toMatchObject({ type: "banner", headline: "Hi" })
    expect(draft.headline).toBe("Two")
    expect((await store.getSingleton("settings", { stage: "draft" }))?.name).toBe("Bakery")
    expect(await failure(store.create("articles", { path: "one" }))).toEqual({ code: "conflict", paths: ["path"] })
  })

  test("swapped names follow their ids", async () => {
    const { db, store: old } = await setUp(open)
    const { post, ann } = await seed(old)
    const { store } = await migrate(db, (s, posts) => {
      const { title, note, tags, body } = posts
      Object.assign(posts, { title: note, note: title, tags: body, body: tags })
      const { authors, tags: tagCollection } = s.collections
      Object.assign(s.collections, { authors: tagCollection, tags: authors })
      posts.author.to = "tags"
      posts.body.to = "authors"
      s.blocks.quote.fields.by.to = "tags"
    })
    const [published] = await both(store, "posts", post)
    expect(published).toMatchObject({ title: "Note", note: "One", author: { id: ann } })
    expect(published.tags[0]).toMatchObject({ type: "hero" })
    expect(published.body).toHaveLength(2)
    expect(await store.count("tags", { where: { name: "Ann" } })).toBe(1)
    expect((await failure(store.create("authors", { name: "red" }))).code).toBe("conflict")
  })

  test("a rename that only changes case works", async () => {
    const { db, store: old } = await setUp(open)
    const { post } = await seed(old)
    const { store } = await migrate(db, (s, posts) => {
      rename(posts, "title", "tiTle")
      rename(posts, "tags", "taGs")
      rename(s.collections, "posts", "poSts")
    })
    const [published] = await both(store, "poSts", post)
    expect(published.tiTle).toBe("One")
    expect(published.taGs).toHaveLength(2)
  })

  test("deletes fields and collections, including unique and linked ones", async () => {
    const { db, store: old } = await setUp(open)
    const { post } = await seed(old)
    const { store, plan } = await migrate(db, (s, posts) => {
      delete posts.slug
      delete posts.title
      delete posts.tags
      delete s.collections.tags
      delete s.singletons.site
    })
    expect(plan.losses.map(({ path, entries }) => [path, entries])).toEqual([
      ["collections.tags", 2],
      ["collections.posts.fields.title", 1],
      ["collections.posts.fields.slug", 1],
      ["collections.posts.fields.tags", 1],
      ["singletons.site", 1],
    ])
    const [published] = await both(store, "posts", post)
    expect(published).not.toHaveProperty("title")
    expect(published.note).toBe("Note")
    expect(Object.keys(await dump(db))).toEqual(["authors", "posts"])
  })

  test("a deleted unique field can be replaced by a new one with its name", async () => {
    const { db, store: old } = await setUp(open)
    const { post } = await seed(old)
    const { store } = await migrate(db, (_s, posts) => (posts.slug = { id: "f_new", type: "slug" }))
    expect((await both(store, "posts", post))[0].slug).toBeNull()
    await store.update("posts", post, { slug: "again" })
    expect((await failure(store.create("posts", { slug: "again" }))).code).toBe("conflict")
  })

  const conversions: [string, string, object, unknown, number][] = [
    // name, field, new settings, expected published value, entries that lose something
    ["slug to text", "slug", { type: "text" }, "one", 0],
    ["select to text", "kind", { type: "text", options: undefined }, "a", 0],
    ["date to text", "day", { type: "text" }, "2026-01-02T00:00:00.000Z", 0],
    ["rich text to JSON", "text", { type: "json" }, { type: "doc" }, 0],
    ["text that is no slug to slug", "note", { type: "slug" }, null, 1],
    ["text to a matching option", "note", { type: "select", options: ["Note"] }, "Note", 0],
    ["text to other options", "note", { type: "select", options: ["x"] }, null, 1],
    ["select to slug", "kind", { type: "slug", options: undefined }, "a", 0],
    ["an unused option removed", "kind", { options: ["a"] }, "a", 0],
    ["a used option removed", "kind", { options: ["b"] }, null, 1],
    ["number to text", "rating", { type: "text" }, null, 1],
    ["text to number", "note", { type: "number" }, null, 1],
    ["boolean to number", "live", { type: "number" }, null, 1],
    ["text to boolean", "note", { type: "boolean" }, null, 1],
    ["blocks to text", "body", { type: "text", allow: undefined }, null, 1],
    ["text to blocks", "note", { type: "blocks", allow: ["hero"] }, [], 1],
    ["links to text", "tags", { type: "text", to: undefined, many: undefined }, null, 1],
    ["text to links", "note", { type: "relation", to: "tags", many: true }, [], 1],
  ]
  test.each(conversions)("converts %s", async (_name, field, settings, expected, entries) => {
    const { db, store: old } = await setUp(open)
    const { post } = await seed(old)
    const { store, plan } = await migrate(db, (_s, posts) => Object.assign(posts[field], settings))
    expect(plan.losses.map((loss) => loss.entries)).toEqual(entries ? [entries] : [])
    const [published, draft] = await both(store, "posts", post)
    expect(published[field]).toEqual(expected)
    expect(draft[field]).toEqual(expected)
    expect([published.title, draft.title]).toEqual(["One", "Two"])
    expect(await store.update("posts", post, { [field]: draft[field] })).toMatchObject({ [field]: expected })
  })

  test("converts relations between one and many, and clears them for another target", async () => {
    const { db, store: old } = await setUp(open)
    const { post, ann, red } = await seed(old)
    const single = await publishNew(old, "posts", { tags: [red] })
    const { store, plan } = await migrate(db, (_s, posts) => {
      posts.author.many = true
      posts.tags.many = false
    })
    expect(plan.losses).toMatchObject([{ path: "collections.posts.fields.tags", entries: 1 }])
    const [published, draft] = await both(store, "posts", post)
    for (const entry of [published, draft]) expect(entry).toMatchObject({ author: [{ id: ann }], tags: { id: red } })
    expect((await both(store, "posts", single))[0]).toMatchObject({ author: [], tags: { id: red } })
    expect(await store.count("posts", { where: { author: { name: "Ann" }, tags: { name: "red" } } })).toBe(1)
  })

  test("clears relations that point to another collection", async () => {
    const { db, store: old } = await setUp(open)
    const { post } = await seed(old)
    const { store, plan } = await migrate(db, (_s, posts) => {
      posts.author.to = "tags"
      posts.tags.to = "authors"
    })
    expect(plan.losses.map((loss) => loss.entries)).toEqual([1, 1])
    expect((await both(store, "posts", post))[0]).toMatchObject({ author: null, tags: [] })
  })

  test("removes only what no longer fits inside blocks", async () => {
    const { db, store: old } = await setUp(open)
    const { post, ann } = await seed(old)
    await publishNew(old, "posts", { title: "No blocks" })
    await publishNew(old, "posts", { title: "Small", body: [{ type: "hero", heading: "x", size: "s" }] })
    const { store, plan } = await migrate(db, (s) => {
      delete s.blocks.hero.fields.heading
      s.blocks.hero.fields.size.options = ["s"]
      s.blocks.quote.fields.by.many = false
    })
    expect(plan.losses.map(({ path, entries }) => [path, entries])).toEqual([
      ["blocks.hero.fields.heading", 2],
      ["blocks.hero.fields.size", 1],
      ["blocks.quote.fields.by", 1],
    ])
    expect((await both(store, "posts", post))[0].body).toEqual([
      { id: "h", type: "hero", size: null },
      { id: "q", type: "quote", by: { id: ann } },
    ])
  })

  test("deleting a block type, or no longer allowing it, removes only those items", async () => {
    const { db, store: old } = await setUp(open)
    const { post } = await seed(old)
    const disallowed = await planFor(db, (_s, posts) => (posts.body.allow = ["hero"]))
    expect(disallowed.losses).toMatchObject([{ path: "collections.posts.fields.body", entries: 1 }])
    const { store, plan } = await migrate(db, (s, posts) => {
      delete s.blocks.quote
      posts.body.allow = ["hero"]
    })
    expect(plan.losses).toMatchObject([{ path: "blocks.quote", entries: 1 }])
    expect((await both(store, "posts", post))[0].body).toEqual([{ id: "h", type: "hero", heading: "Hi", size: "l" }])
  })

  test("deleting something unused loses nothing", async () => {
    const { db, store } = await setUp(open)
    await store.create("posts", { title: "Only a title", body: [{ type: "hero" }] })
    const plan = await planFor(db, (s, posts) => {
      for (const field of ["note", "slug", "tags", "rating"]) delete posts[field]
      delete s.collections.tags
      delete s.singletons.site
      delete s.blocks.quote
      delete s.blocks.hero.fields.heading
      posts.body.allow = ["hero"]
    })
    expect(plan.losses).toEqual([])
    expect(plan.changes.length).toBeGreaterThan(7)
  })

  test("reordering fields and changing labels changes no content and loses nothing", async () => {
    const db = await open()
    await applySchema(db, base as SchemaDef, { source: "file" })
    await seed(createStore(db, parseSchema(base)))
    const { _schema_revisions: before, ...content } = await dump(db)
    const plan = await applySchema(
      db,
      edited((s, posts) => {
        s.collections.posts.fields = { body: posts.body, ...posts }
        s.collections.posts.label = "News"
        s.collections.posts.icon = "newspaper"
        posts.kind.options = ["b", "a"]
        posts.kind.label = "Kind of post"
        s.blocks.hero.fields = { size: s.blocks.hero.fields.size, heading: s.blocks.hero.fields.heading }
        s.blocks.hero.label = "Banner"
      }),
      { source: "live" },
    )
    expect(plan).toMatchObject({ losses: [], blocked: [], warnings: [] })
    expect(plan.changes.map((change) => change.kind).toSorted()).toEqual(
      ["changeIcon", "relabel", "relabel", "relabel", "reorder", "reorder", "reorder"],
    )
    const { _schema_revisions: after, ...contentAfter } = await dump(db)
    expect(contentAfter).toEqual(content)
    expect(JSON.parse(after!)).toHaveLength(JSON.parse(before!).length + 1)
  })

  test("planning changes nothing", async () => {
    const { db, store } = await setUp(open)
    await seed(store)
    const before = await dump(db)
    await planFor(db, (s, posts) => {
      posts.author.many = true
      posts.note.type = "number"
      posts.title.unique = true
      delete s.blocks.quote
      posts.body.allow = ["hero"]
    })
    expect(await dump(db)).toEqual(before)
  })

  test("making a field unique is blocked while values repeat or are too long", async () => {
    const { db, store } = await setUp(open)
    const unique: Edit = (_s, posts) => Object.assign(posts.title, { unique: true })
    const ids = []
    for (const title of ["same", "same", "other", null, null]) ids.push((await store.create("posts", { title })).id)
    await store.publish("posts", ids[2]!)
    expect((await planFor(db, unique)).blocked).toMatchObject([{ path: "collections.posts.fields.title", entries: 2 }])
    await store.update("posts", ids[0]!, { title: "x".repeat(501) })
    expect((await planFor(db, unique)).blocked).toMatchObject([{ path: "collections.posts.fields.title", entries: 1 }])
    await store.update("posts", ids[0]!, { title: "fixed" })
    const { store: after, plan } = await migrate(db, unique)
    expect(plan.blocked).toEqual([])
    expect((await failure(after.create("posts", { title: "other" }))).code).toBe("conflict")
  })

  test("repeated values are also found after conversion", async () => {
    const { db, store } = await setUp(open)
    for (let n = 0; n < 2; n++) await store.create("posts", { kind: "a" })
    const plan = await planFor(db, (_s, posts) => (posts.kind = { id: "f_kind", type: "slug" }))
    expect(plan.blocked).toMatchObject([{ path: "collections.posts.fields.kind", entries: 2 }])
  })

  test("requiring a field warns about published entries without a value", async () => {
    const { db, store } = await setUp(open)
    await publishNew(store, "posts", { title: "Has one", body: [{ type: "hero", heading: "Hi" }] })
    await publishNew(store, "posts", { body: [{ type: "hero" }] })
    await store.create("posts", {})
    const plan = await planFor(db, (s, posts) => {
      posts.title.required = true
      posts.extra = { id: "f_extra", type: "text", required: true }
      s.blocks.hero.fields.heading.required = true
    })
    expect(plan.losses).toEqual([])
    expect(plan.warnings).toHaveLength(3)
    expect(plan.warnings[0]).toMatch(/^1 published entry .*"title"/)
    expect(plan.warnings[1]).toMatch(/^2 published entries .*"extra"/)
    expect(plan.warnings[2]).toMatch(/^1 published entry .*"heading"/)
  })

  test("converts more than 500 entries", async () => {
    const { db, store: old } = await setUp(open)
    const now = new Date().toISOString()
    const rows = Array.from({ length: 1100 }, (_, n) => ({
      id: `id-${String(n % 550).padStart(4, "0")}`,
      stage: n < 550 ? "draft" : "published",
      version: 1,
      createdAt: now,
      updatedAt: now,
      note: n % 2 ? "yes" : "no",
    }))
    for (let n = 0; n < rows.length; n += 275) await db.kysely.insertInto("posts").values(rows.slice(n, n + 275)).execute()
    expect(await old.count("posts", {})).toBe(550)
    const { store, plan } = await migrate(db, (_s, posts) => Object.assign(posts.note, { type: "select", options: ["yes"] }))
    expect(plan.losses).toMatchObject([{ entries: 275 }])
    for (const stage of ["draft", "published"]) {
      expect(await store.count("posts", { where: { note: "yes" }, stage })).toBe(275)
      expect(await store.count("posts", { where: { note: null }, stage })).toBe(275)
    }
  })

  test("a failure partway leaves tables and content as they were", async () => {
    const { db, store } = await setUp(open)
    await seed(store)
    const before = await dump(db)
    const to = parseSchema(
      edited((s, posts) => {
        rename(posts, "title", "headline")
        posts.author.many = true
        delete posts.slug
        rename(s.collections, "posts", "articles")
      }),
    )
    const failing = db.kysely.transaction().execute(async (trx) => {
      await executeMigration(trx, db.kind, parseSchema(base), to)
      throw new Error("stop")
    })
    await expect(failing).rejects.toThrow("stop")
    expect(await dump(db)).toEqual(before)
    expect((await failure(store.create("posts", { slug: "one" }))).code).toBe("conflict")
  })

  test("adds updatedBy to tables made before it existed, keeping their content", async () => {
    const db = await open()
    await applySchema(db, blogSchema, { source: "file" })
    const store = createStore(db, parseSchema(blogSchema))
    await store.create("posts", { title: "Kept" })
    await db.kysely.schema.alterTable("posts").dropColumn("updatedBy").execute() // what milestone 3 made
    await applySchema(db, blogSchema, { source: "file" }) // nothing to change in the schema itself
    expect(await columnNames(db, "posts")).toContain("updatedBy")
    expect((await store.find("posts", { stage: "draft" }))[0]!.title).toBe("Kept")
  })

  test("gives new tables an updatedBy column", async () => {
    const db = await open()
    await applySchema(db, blogSchema, { source: "file" })
    for (const table of ["posts", "authors", "pages", "siteSettings"]) expect(await columnNames(db, table)).toContain("updatedBy")
  })

  test("leaves tables powcket didn't create alone", async () => {
    const db = await open()
    await db.kysely.schema.createTable("posts").addColumn("title", "text").execute()
    await expect(applySchema(db, blogSchema, { source: "file" })).rejects.toThrow(MigrationError)
    expect(await columnNames(db, "posts")).not.toContain("updatedBy")
  })
})
