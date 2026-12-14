import { defineSchema } from "@powcket/schema"
import { parseSchema } from "@powcket/schema/validate"
import { expect, test } from "vitest"
import { WEBHOOK_EVENTS, WEBHOOKS } from "../src/auth/tables.ts"
import { createStore } from "../src/content/store.ts"
import { createFiles } from "../src/files/files.ts"
import { openStorage } from "../src/files/storage.ts"
import { createRecorder, newEventId } from "../src/webhooks/events.ts"
import { openApp, send } from "./access.ts"
import { describeEachDb, type OpenDb } from "./databases.ts"
import { failure } from "./failure.ts"
import { insertFile } from "./fixtures.ts"

const def = defineSchema({
  collections: {
    posts: {
      id: "c_posts",
      fields: {
        title: { id: "f_title", type: "text", required: true },
        slug: { id: "f_slug", type: "slug" },
        other: { id: "f_other", type: "slug" },
        cover: { id: "f_cover", type: "media" },
      },
    },
    tags: { id: "c_tags", fields: { name: { id: "f_name", type: "text", unique: true } } },
  },
  singletons: { home: { id: "s_home", fields: { title: { id: "f_title", type: "text" } } } },
})

async function setUp(open: OpenDb) {
  const db = await open()
  const opened = await openApp(db, def)
  const webhook = (id: string, enabled: 0 | 1) => ({ id, name: id, url: "http://localhost/", secret: "whsec_x", enabled, createdAt: "2026-01-01T00:00:00.000Z", attempts: 0 })
  await db.kysely.insertInto(WEBHOOKS).values([webhook("on", 1), webhook("off", 0)]).execute()
  let recorded = 0
  const record = createRecorder(() => void recorded++)
  const store = createStore(db, parseSchema(def), { record })
  /** The events since the last time, without their ids and times. */
  const events = async () => {
    const rows = await db.kysely.selectFrom(WEBHOOK_EVENTS).selectAll().orderBy("id").execute()
    await db.kysely.deleteFrom(WEBHOOK_EVENTS).execute()
    expect(recorded).toBe(rows.length)
    recorded = 0
    return rows.map((row) => {
      const { id, at, ...event } = JSON.parse(row.data)
      expect(row).toMatchObject({ id, webhookId: "on", createdAt: at })
      return event
    })
  }
  const about = (event: string, id: string, entry: object = { slug: null }, type = "posts") => ({ event, kind: "collection", type, entry: { id, ...entry } })
  return { ...opened, db, store, record, events, about }
}

describeEachDb("webhook events", (open) => {
  test("an entry's way through the live site", async () => {
    const { store, events, about } = await setUp(open)
    const { id } = await store.create("posts", { title: "Hi", slug: "hi", other: "x" })
    await store.update("posts", id, { title: "Hello" })
    expect(await events()).toEqual([])
    await store.publish("posts", id)
    await store.publish("posts", id)
    await store.update("posts", id, { slug: "draft" })
    await store.unpublish("posts", id)
    expect(await events()).toEqual([
      about("entry.published", id, { slug: "hi" }),
      about("entry.updated", id, { slug: "hi" }),
      about("entry.unpublished", id, { slug: "hi" }),
    ])
    await store.unpublish("posts", id)
    expect(await events()).toEqual([])
    await store.publish("posts", id)
    await store.delete("posts", id)
    expect(await events()).toEqual([about("entry.published", id, { slug: "draft" }), about("entry.deleted", id, { slug: "draft" })])
    const unseen = await store.create("posts", { title: "Never live" })
    await store.delete("posts", unseen.id)
    expect(await events()).toEqual([])
  })

  test("singletons, and types without a slug", async () => {
    const { store, events, about } = await setUp(open)
    await store.updateSingleton("home", { title: "Hi" })
    await store.publish("home", "singleton")
    const tag = await store.create("tags", { name: "a" })
    await store.publish("tags", tag.id)
    expect(await events()).toEqual([
      { event: "entry.published", kind: "singleton", type: "home", entry: { id: "singleton", slug: null } },
      about("entry.published", tag.id, { slug: null }, "tags"),
    ])
  })

  test("a new slug comes with the one that was live", async () => {
    const { store, events, about } = await setUp(open)
    const { id } = await store.create("posts", { title: "Hi", slug: "a" })
    await store.publish("posts", id)
    await store.update("posts", id, { slug: "b" })
    await store.update("posts", id, { slug: "c" })
    await store.publish("posts", id)
    expect((await events())[1]).toEqual(about("entry.updated", id, { slug: "c", previousSlug: "a" }))
    const empty = await store.create("posts", { title: "Hi" })
    await store.publish("posts", empty.id)
    await store.update("posts", empty.id, { slug: "now" })
    await store.publish("posts", empty.id)
    expect((await events())[1]).toEqual(about("entry.updated", empty.id, { slug: "now" }))
  })

  test("a publish that fails leaves no event, and an event that fails leaves nothing published", async () => {
    const { db, store, events } = await setUp(open)
    const empty = await store.create("posts", {})
    expect(await failure(store.publish("posts", empty.id))).toMatchObject({ code: "invalid" })
    const tag = await store.create("tags", { name: "a" })
    await store.publish("tags", tag.id)
    await store.update("tags", tag.id, { name: "b" })
    const other = await store.create("tags", { name: "a" })
    await events()
    expect(await failure(store.publish("tags", other.id))).toMatchObject({ code: "conflict" })
    expect(await db.kysely.selectFrom(WEBHOOK_EVENTS).selectAll().execute()).toEqual([])

    const broken = createStore(db, parseSchema(def), { record: () => Promise.reject(new Error("full")) })
    const post = await store.create("posts", { title: "Hi" })
    await expect(broken.publish("posts", post.id)).rejects.toThrow("full")
    expect(await store.count("posts", {})).toBe(0)
  })

  test("files count when something live uses them", async () => {
    const { db, options, events, record, store, tokens } = await setUp(open)
    const { createApp } = await import("../src/api/app.ts")
    const files = createFiles(db, openStorage(undefined, ":memory:"), 1000, { record })
    const app = createApp({ ...options, store, files })
    const alt = (id: string, text: string) => send(app, "PATCH", `files/${id}`, { token: tokens.write, body: { alt: text } })
    const remove = (id: string) => send(app, "DELETE", `files/${id}?force=true`, { token: tokens.write })
    for (const id of ["live", "draft", "unused"]) await insertFile(db, id)
    const post = await store.create("posts", { title: "Hi", cover: "live" })
    await store.publish("posts", post.id)
    await store.create("posts", { title: "Hi", cover: "draft" })
    await events()

    for (const id of ["live", "draft", "unused"]) expect((await alt(id, "New")).body.data.alt).toBe("New")
    expect(await events()).toEqual([{ event: "file.updated", file: { id: "live" } }])
    expect((await alt("live", "New")).status).toBe(200) // the same text
    expect((await alt("nope", "New")).status).toBe(404)
    expect(await events()).toEqual([])
    for (const id of ["live", "draft", "unused"]) expect((await remove(id)).status).toBe(200)
    expect(await events()).toEqual([{ event: "file.deleted", file: { id: "live" } }])
  })
})

test("event ids are unique and in order", () => {
  const ids = Array.from({ length: 5000 }, () => newEventId())
  expect(new Set(ids).size).toBe(ids.length)
  expect(ids.toSorted()).toEqual(ids)
  for (const id of ids.slice(0, 5)) expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/)
})
