import { defineSchema } from "@powcket/schema"
import { parseSchema, type ParsedSchema } from "@powcket/schema/validate"
import { expect, test } from "vitest"
import { createAuth } from "../src/auth/auth.ts"
import { createAuthTables } from "../src/auth/tables.ts"
import type { Actor } from "../src/content/actors.ts"
import { createStore } from "../src/content/store.ts"
import type { Db } from "../src/db/open.ts"
import { createReleases, type Releases } from "../src/releases/releases.ts"
import { RELEASES } from "../src/releases/tables.ts"
import { createTables, describeEachDb, type OpenDb } from "./databases.ts"
import { failure } from "./failure.ts"
import { blog, blogSchema } from "./fixtures.ts"

/** The store and releases of a server that serves this schema. */
function serve(db: Db, schema: ParsedSchema) {
  const events: { event: string; type: string }[] = []
  let releases: Releases
  const store = createStore(db, schema, {
    record: async (_trx, event) => void events.push({ event: event.event, type: "type" in event ? event.type : "" }),
    leaveRelease: (trx, entity, id) => releases.leave(trx, entity, id),
  })
  releases = createReleases(db, schema, store)
  return { store, releases, events }
}

async function setUp(open: OpenDb) {
  const db = await open()
  await createTables(db, blog)
  await createAuthTables(db)
  const auth = createAuth(db)
  const { user } = await auth.join({ code: (await auth.createSetupCode())!, email: "a@example.com", name: "Aina", password: "long password" })
  const by: Actor = { kind: "user", id: user.id }
  const served = serve(db, blog)
  const { store, releases } = served
  const post = async (title: string | null, more: object = {}) => (await store.create("posts", { title, ...more })).id
  const livePost = async (title: string) => {
    const id = await post(title)
    await store.publish("posts", id)
    return id
  }
  const release = async (name: string, ...ids: string[]) => {
    const { id } = await releases.create({ name }, by)
    for (const entry of ids) await releases.addItem(id, { type: "posts", id: entry, action: "publish" }, by)
    return id
  }
  return { db, auth, by, ...served, post, livePost, release }
}

/** The blog with another set of collections, as if someone had changed the schema. */
const withCollections = (collections: object) => parseSchema(defineSchema({ ...blogSchema, collections, singletons: {}, blocks: {} } as any))

describeEachDb("releases", (open) => {
  test("creates, renames and lists releases", async () => {
    const { releases, by } = await setUp(open)
    const spring = await releases.create({ name: "  Spring launch " }, by)
    expect(spring).toEqual({
      id: expect.any(String), name: "Spring launch", status: "open", items: 0, list: [], problems: [], late: false,
      publishAt: null, publishedAt: null, scheduledBy: null, publishedBy: null, createdAt: expect.stringMatching(/Z$/),
    })
    const { id } = await releases.create({ name: "Footer" }, by)
    for (const name of ["", "   ", "x".repeat(81), 5, "Spring launch"]) {
      expect(await failure(releases.create({ name }, by))).toEqual({ code: "invalid", paths: ["name"] })
      expect(await failure(releases.rename(id, { name }))).toEqual({ code: "invalid", paths: ["name"] })
    }
    expect((await releases.rename(id, { name: "Footer" })).name).toBe("Footer") // its own name isn't taken
    expect((await releases.rename(id, { name: "A footer" })).name).toBe("A footer")
    expect((await releases.list()).map(({ name }) => name)).toEqual(["A footer", "Spring launch"])
    await releases.remove(id)
    expect(await releases.list()).toHaveLength(1)
    expect(await failure(releases.get(id))).toEqual({ code: "not_found", paths: [] })
  })

  test("lists by schedule, then by name, with published ones last", async () => {
    const { db, releases, release } = await setUp(open)
    const set = (id: string, values: object) => db.kysely.updateTable(RELEASES).set(values).where("id", "=", id).execute()
    await release("B")
    await release("A")
    await set(await release("Late"), { status: "scheduled", publishAt: "2030-02-01T00:00:00.000Z" })
    await set(await release("Early"), { status: "scheduled", publishAt: "2030-01-01T00:00:00.000Z" })
    await set(await release("Old"), { status: "published", active: null, publishedAt: "2026-01-01T00:00:00.000Z" })
    await set(await release("New"), { status: "published", active: null, publishedAt: "2026-02-01T00:00:00.000Z" })
    expect((await releases.list()).map(({ name }) => name)).toEqual(["Early", "Late", "A", "B", "New", "Old"])
  })

  test("an entry is in one release at a time, and adding it again moves it", async () => {
    const { releases, release, post, by } = await setUp(open)
    const a = await post("A")
    const [first, second] = [await release("First", a), await release("Second")]
    expect((await releases.get(first)).list).toMatchObject([
      { type: "posts", entryId: a, title: "A", action: "publish", addedBy: { kind: "user", name: "Aina" }, notes: [], issues: [], publishedVersion: null },
    ])
    expect((await releases.addItem(second, { type: "posts", id: a, action: "publish" }, by)).items).toBe(1)
    expect(await releases.get(first)).toMatchObject({ items: 0, list: [] })
    expect(await releases.entries("posts")).toEqual([
      { entryId: a, action: "publish", release: { id: second, name: "Second", status: "open", publishAt: null } },
    ])
    expect((await releases.removeItem(second, "posts", a)).list).toEqual([])
    expect(await failure(releases.removeItem(second, "posts", a))).toEqual({ code: "not_found", paths: [] })
  })

  test("two adds at once can't put one entry in two releases", async () => {
    const { releases, release, post, by } = await setUp(open)
    const a = await post("A")
    const ids = [await release("First"), await release("Second")]
    const added = await Promise.allSettled(ids.map((id) => releases.addItem(id, { type: "posts", id: a, action: "publish" }, by)))
    for (const result of added) if (result.status === "rejected") expect(result.reason).toMatchObject({ code: "conflict" })
    const counts = await Promise.all(ids.map(async (id) => (await releases.get(id)).items))
    expect(counts.sort()).toEqual([0, 1])
  })

  test("refuses entries that don't exist and input that isn't right", async () => {
    const { releases, release, post, by } = await setUp(open)
    const [id, a] = [await release("R"), await post("A")]
    const add = (input: unknown) => failure(releases.addItem(id, input, by))
    expect(await add({ type: "posts", id: "nope", action: "publish" })).toEqual({ code: "not_found", paths: [] })
    expect(await add({ type: "nope", id: a, action: "publish" })).toEqual({ code: "invalid", paths: ["type"] })
    expect(await add({ type: "posts", action: "publish" })).toEqual({ code: "invalid", paths: ["id"] })
    expect(await add({ type: "posts", id: a, action: "delete" })).toEqual({ code: "invalid", paths: ["action"] })
    expect(await add(null)).toEqual({ code: "invalid", paths: ["input"] })
    expect(await failure(releases.addItem("nope", { type: "posts", id: a, action: "publish" }, by))).toMatchObject({ code: "not_found" })
  })

  test("singletons go in releases too", async () => {
    const { store, releases, release, by } = await setUp(open)
    await store.updateSingleton("siteSettings", { name: "Site" })
    const id = await release("R")
    const added = await releases.addItem(id, { type: "siteSettings", action: "publish" }, by)
    expect(added.list).toMatchObject([{ type: "siteSettings", entryId: null, title: "Site" }])
    expect(await releases.entries("siteSettings")).toMatchObject([{ entryId: null, release: { id } }])
    expect((await releases.removeItem(id, "siteSettings")).items).toBe(0)
  })

  test("unpublish needs a live entry", async () => {
    const { releases, release, post, livePost, by } = await setUp(open)
    const id = await release("R")
    expect(await failure(releases.addItem(id, { type: "posts", id: await post("A"), action: "unpublish" }, by))).toEqual({ code: "invalid", paths: ["action"] })
    const added = await releases.addItem(id, { type: "posts", id: await livePost("B"), action: "unpublish" }, by)
    expect(added.list).toMatchObject([{ title: "B", action: "unpublish", notes: [] }])
  })

  test("notes say what publishing would do", async () => {
    const { store, releases, release, post, livePost } = await setUp(open)
    const [edited, untitled, done] = [await post("Edited"), await post(null), await livePost("Done")]
    const id = await release("R", edited, untitled, done)
    await store.update("posts", edited, { title: "Edited again" })
    const { list } = await releases.get(id)
    expect(list.find(({ entryId }) => entryId === edited)).toMatchObject({ title: "Edited again", notes: ["changed"] })
    expect(list.find(({ entryId }) => entryId === untitled)).toMatchObject({ title: null, notes: ["needs_value"], issues: [{ path: "title" }] })
    expect(list.find(({ entryId }) => entryId === done)).toMatchObject({ notes: ["nothing_to_publish"] })
  })

  test("renaming a collection keeps its items", async () => {
    const { db, release, post } = await setUp(open)
    const a = await post("A")
    const id = await release("R", a)
    await db.kysely.schema.alterTable("posts").renameTo("articles").execute()
    const { posts } = blogSchema.collections
    const renamed = withCollections({ articles: { id: posts.id, fields: { title: posts.fields.title } } })
    const { releases } = serve(db, renamed)
    expect((await releases.get(id)).list).toMatchObject([{ type: "articles", entryId: a, title: "A", notes: [] }])
    expect(await releases.entries("articles")).toHaveLength(1)
  })

  test("an item whose type is gone is noted as gone", async () => {
    const { db, store, releases, release, by } = await setUp(open)
    const page = await store.create("pages", { title: "About" })
    const id = await release("R")
    await releases.addItem(id, { type: "pages", id: page.id, action: "publish" }, by)
    const after = serve(db, withCollections({ tags: blogSchema.collections.tags }))
    expect((await after.releases.get(id)).list).toMatchObject([{ type: null, entryId: page.id, title: "About", notes: ["gone"] }])
  })

  test("leave takes an entry out of its release", async () => {
    const { store, releases, release, post } = await setUp(open)
    const [a, b, c] = [await post("A"), await post("B"), await post("C")]
    const id = await release("R", a, b, c)
    await store.publish("posts", a)
    await store.unpublish("posts", b)
    await store.delete("posts", c)
    expect((await releases.get(id)).list).toEqual([])
  })

  test("a publish that is refused leaves the entry in its release", async () => {
    const { store, releases, release, post } = await setUp(open)
    const a = await post(null)
    const id = await release("R", a)
    expect(await failure(store.publish("posts", a))).toEqual({ code: "invalid", paths: ["title"] })
    expect((await releases.get(id)).items).toBe(1)
  })

  test("a release can't be changed once published, but can while it is scheduled", async () => {
    const { db, releases, release, post, by } = await setUp(open)
    const [a, b] = [await post("A"), await post("B")]
    const id = await release("R", a)
    const set = (status: string) => db.kysely.updateTable(RELEASES).set({ status }).where("id", "=", id).execute()
    const item = { type: "posts", id: b, action: "publish" }
    for (const status of ["published", "publishing"]) {
      await set(status)
      // One at a time: started together, a refusal could land before anything awaits it.
      const changes = [
        () => releases.rename(id, { name: "X" }),
        () => releases.addItem(id, item, by),
        () => releases.removeItem(id, "posts", a),
        () => releases.remove(id),
      ]
      for (const change of changes) expect(await failure(change())).toEqual({ code: "conflict", paths: [] })
    }
    await set("scheduled")
    expect((await releases.addItem(id, item, by)).items).toBe(2)
  })

  test("publishes every item at once, as the latest draft", async () => {
    const { store, releases, events, release, post, livePost, by } = await setUp(open)
    const [a, old] = [await post("A"), await livePost("Old")]
    const id = await release("R", a)
    await releases.addItem(id, { type: "posts", id: old, action: "unpublish" }, by)
    await store.update("posts", a, { title: "A, edited" })
    events.length = 0
    const published = await releases.publish(id, by)
    expect(published).toMatchObject({ status: "published", publishedBy: { name: "Aina" }, publishAt: null, late: false, problems: [] })
    expect(published.publishedAt).toMatch(/Z$/)
    expect(published.list.map(({ entryId, publishedVersion, notes }) => [entryId, publishedVersion, notes]).sort()).toEqual([[a, 2, []], [old, 1, []]].sort())
    expect((await store.find("posts", {})).map((entry) => entry.title)).toEqual(["A, edited"])
    expect(events.map(({ event }) => event).sort()).toEqual(["entry.published", "entry.unpublished"])
    expect(await releases.entries("posts")).toEqual([])
    // The name and the entry are free again, and the record keeps the entry's name when it is deleted.
    const next = await release("R", a)
    expect((await releases.get(next)).items).toBe(1)
    await store.delete("posts", a)
    expect((await releases.get(id)).list.find(({ entryId }) => entryId === a)).toMatchObject({ title: "A, edited", notes: [] })
    expect(await failure(releases.publish(id, by))).toEqual({ code: "conflict", paths: [] })
  })

  test("one item that can't be published fails the whole release", async () => {
    const { store, releases, events, release, post, by } = await setUp(open)
    const [a, b] = [await post("A"), await post(null, { slug: "b" })]
    const id = await release("R", a, b)
    const failed = await releases.publish(id, by)
    expect(failed).toMatchObject({ status: "failed", publishedAt: null, publishedBy: null, items: 2 })
    expect(failed.problems).toEqual([{ type: "posts", entryId: b, title: null, message: expect.any(String), path: "title" }])
    expect(await store.count("posts", {})).toBe(0)
    expect(events).toEqual([])
    expect((await releases.list())[0]).toMatchObject({ status: "failed", problems: [{ entryId: b }] })
  })

  test("a field that became required since an entry was added fails the release", async () => {
    const { db, release, post, by } = await setUp(open)
    const id = await release("R", await post("A"))
    const { companies, authors, tags, posts } = blogSchema.collections
    const rating = { ...posts.fields.rating, required: true }
    const stricter = withCollections({ companies, authors, tags, posts: { ...posts, fields: { ...posts.fields, rating } } })
    const { store, releases } = serve(db, stricter)
    expect(await releases.publish(id, by)).toMatchObject({ status: "failed", problems: [{ type: "posts", title: "A", path: "rating" }] })
    expect(await store.count("posts", {})).toBe(0)
  })

  test("a unique clash with an entry outside fails the release, which can go out once that is fixed", async () => {
    const { store, releases, release, post, livePost, by } = await setUp(open)
    const taken = await livePost("Taken")
    await store.update("posts", taken, { slug: "moved" })
    const [a, b] = [await post("A"), await post("B", { slug: "taken" })]
    const id = await release("R", a, b)
    expect(await releases.publish(id, by)).toMatchObject({
      status: "failed",
      problems: [{ type: "posts", entryId: b, title: "B", path: "slug", message: "is already used by another entry" }],
    })
    expect(await store.count("posts", {})).toBe(1)
    await store.update("posts", b, { slug: "b" })
    expect(await releases.publish(id, by)).toMatchObject({ status: "published", problems: [] })
    expect(await store.count("posts", {})).toBe(3)
  })

  test("items whose type is gone are left out and listed", async () => {
    const { db, store, releases, release, by } = await setUp(open)
    const [page, tag] = [await store.create("pages", { title: "About" }), await store.create("tags", { name: "red" })]
    const id = await release("R")
    await releases.addItem(id, { type: "pages", id: page.id, action: "publish" }, by)
    await releases.addItem(id, { type: "tags", id: tag.id, action: "publish" }, by)
    const after = serve(db, withCollections({ tags: blogSchema.collections.tags }))
    const published = await after.releases.publish(id, by)
    expect(published.status).toBe("published")
    expect(published.list.map(({ type, title, notes, publishedVersion }) => ({ type, title, notes, publishedVersion }))).toEqual(
      expect.arrayContaining([
        { type: null, title: "About", notes: ["gone"], publishedVersion: null },
        { type: "tags", title: "red", notes: [], publishedVersion: 1 },
      ]),
    )
    expect(await after.store.count("tags", {})).toBe(1)
  })

  test("an empty release can't be published or scheduled", async () => {
    const { releases, release, by } = await setUp(open)
    const id = await release("R")
    expect(await failure(releases.publish(id, by))).toMatchObject({ code: "invalid" })
    expect(await failure(releases.schedule(id, { at: "2030-01-01T00:00:00Z" }, by))).toMatchObject({ code: "invalid" })
    expect((await releases.get(id)).status).toBe("open")
  })

  test("publishing doesn't make the editor's next save stale", async () => {
    const { store, releases, release, post, by } = await setUp(open)
    const a = await post("A")
    const [{ version }] = (await store.find("posts", { stage: "draft" })) as any
    await releases.publish(await release("R", a), by)
    expect(await store.update("posts", a, { title: "B" }, { version })).toMatchObject({ version: version + 1, publishedVersion: version })
  })

  const claim = (db: Db, id: string, claimId: string, claimedUntil: string, more: object = {}) =>
    db.kysely.updateTable(RELEASES).set({ status: "publishing", claimId, claimedUntil, ...more }).where("id", "=", id).execute()

  test("a claim that isn't ours publishes nothing", async () => {
    const { db, store, releases, release, post, by } = await setUp(open)
    const id = await release("R", await post("A"))
    await claim(db, id, "other", "2999-01-01T00:00:00.000Z")
    expect(await releases.publish(id, null, { claimId: "mine" })).toMatchObject({ status: "publishing" })
    expect(await failure(releases.publish(id, by))).toEqual({ code: "conflict", paths: [] })
    expect(await store.count("posts", {})).toBe(0)
    await claim(db, id, "other", "2020-01-01T00:00:00.000Z") // that server crashed
    expect(await releases.publish(id, by)).toMatchObject({ status: "published" })
  })

  test("with a claim it publishes as whoever scheduled it, and an empty release fails", async () => {
    const { db, store, releases, release, post, by } = await setUp(open)
    const a = await post("A")
    const [full, empty] = [await release("Full", a), await release("Empty")]
    const now = new Date("2030-01-01T00:00:10.000Z")
    for (const id of [full, empty])
      await claim(db, id, "mine", "2999-01-01T00:00:00.000Z", { publishAt: "2030-01-01T00:00:00.000Z", scheduledBy: `user:${by.id}` })
    expect(await releases.publish(full, null, { claimId: "mine", now })).toMatchObject({
      status: "published", publishAt: "2030-01-01T00:00:00.000Z", publishedAt: now.toISOString(), scheduledBy: { name: "Aina" }, publishedBy: null, late: false,
    })
    expect((await store.find("posts", { stage: "draft" }))[0]).toMatchObject({ updatedBy: { name: "Aina" }, publishedVersion: 1 })
    expect(await releases.publish(empty, null, { claimId: "mine", now })).toMatchObject({
      status: "failed", problems: [{ type: null, entryId: null, title: null, message: "The release has no entries" }],
    })
  })

  test("schedule needs a time in the future, with an offset", async () => {
    const { db, releases, release, post, by } = await setUp(open)
    const id = await release("R", await post("A"))
    for (const at of ["2020-01-01T00:00:00Z", "2030-01-01T09:00", "2030-01-01", "2030-02-30T09:00:00Z", "soon", 5, undefined])
      expect([at, await failure(releases.schedule(id, { at }, by))]).toEqual([at, { code: "invalid", paths: ["at"] }])
    expect(await releases.schedule(id, { at: "2030-01-01T09:00:00+08:00" }, by)).toMatchObject({
      status: "scheduled", publishAt: "2030-01-01T01:00:00.000Z", scheduledBy: { name: "Aina" },
    })
    expect((await releases.schedule(id, { at: "2031-01-01T09:00Z" }, by)).publishAt).toBe("2031-01-01T09:00:00.000Z")
    expect(await releases.unschedule(id)).toMatchObject({ status: "open", publishAt: null, scheduledBy: null })
    expect(await failure(releases.unschedule(id))).toEqual({ code: "conflict", paths: [] })
    await db.kysely.updateTable(RELEASES).set({ status: "failed", problems: "[]" }).where("id", "=", id).execute()
    expect(await releases.schedule(id, { at: "2031-01-01T09:00Z" }, by)).toMatchObject({ status: "scheduled", problems: [] })
  })
})
