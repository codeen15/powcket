import { mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import type { SchemaDef } from "@powcket/schema"
import { expect, test } from "vitest"
import { createApp } from "../src/api/app.ts"
import { applySchema } from "../src/migrate/apply.ts"
import { setLock } from "../src/migrate/lock.ts"
import { listRevisions, latestRevision } from "../src/migrate/revisions.ts"
import { createSchemaControl, type SchemaFileLink } from "../src/schema-control.ts"
import { openApp, PASSWORD, send } from "./access.ts"
import { describeEachDb, dump, type OpenDb } from "./databases.ts"

const start: SchemaDef = {
  collections: {
    posts: {
      id: "c_posts",
      fields: { title: { id: "f_title", type: "text" }, note: { id: "f_note", type: "text" } },
    },
  },
}
const withoutNote: SchemaDef = {
  collections: { posts: { id: "c_posts", fields: { title: { id: "f_title", type: "text" } } } },
}
const withSummary: SchemaDef = {
  collections: {
    posts: {
      id: "c_posts",
      fields: { ...start.collections!.posts!.fields, summary: { id: "f_summary", type: "text" } },
    },
  },
}

describeEachDb("schema API", (open: OpenDb) => {
  async function setUp() {
    const db = await open()
    const opened = await openApp(db, start)
    const as = (method: string, path: string, body?: unknown) =>
      send(opened.app, method, path, { cookie: opened.cookies.owner, body })
    const revision = async () => (await latestRevision(db.kysely, db.kind))?.id ?? null
    const revisions = async () => (await listRevisions(db.kysely, db.kind)).length
    const notes = async (count: number) => {
      for (let n = 0; n < count; n++) await opened.store.create("posts", { title: `Post ${n}`, note: `Note ${n}` })
    }
    /** Saves with nothing to delete, unless the body says otherwise. */
    const save = (body: object) => as("PUT", "schema", { allowDestructive: false, losses: [], ...body })
    const unlock = async () => expect((await as("POST", "schema/unlock")).status).toBe(200)
    return { db, opened, as, save, unlock, revision, revisions, notes }
  }

  test("state starts locked in production", async () => {
    const { as, revision } = await setUp()
    const { status, body } = await as("GET", "schema/state")
    expect(status).toBe(200)
    expect(body.data).toEqual({
      schema: start,
      revision: await revision(),
      mode: "production",
      file: null,
      lock: { locked: true, changedBy: null, changedAt: null },
    })
  })

  test("unlock records who and when", async () => {
    const { as, opened } = await setUp()
    const before = new Date().toISOString()
    const { status, body } = await as("POST", "schema/unlock")
    expect(status).toBe(200)
    expect(body.data).toEqual({ locked: false, changedBy: { name: "owner" }, changedAt: expect.any(String) })
    expect(body.data.changedAt >= before).toBe(true)
    expect((await as("GET", "schema/state")).body.data.lock).toEqual(body.data)

    const locked = (await as("POST", "schema/lock")).body.data
    expect(locked).toMatchObject({ locked: true, changedBy: { name: "owner" } })
    // Someone who was removed can't be named.
    const code = (await opened.auth.createInvite("owner")).code
    const { user: xan } = await opened.auth.join({ code, email: "xan@example.com", name: "Xan", password: PASSWORD })
    await opened.options.schemaControl.setLocked(false, xan.id)
    await opened.auth.removeUser(xan.id)
    expect((await as("GET", "schema/state")).body.data.lock).toMatchObject({ locked: false, changedBy: null })
  })

  test("saving while locked answers locked and changes nothing", async () => {
    const { db, as, save, revision } = await setUp()
    const before = await dump(db)
    const { status, body } = await save({ schema: withSummary, base: await revision() })
    expect([status, body.error.code]).toEqual([409, "locked"])
    expect(await dump(db)).toEqual(before)
    expect((await as("GET", "schema")).body.data).toEqual(start)
  })

  test("a lock set while a save waits for the schema lock stops the save", async () => {
    const { db, opened, unlock, revision } = await setUp()
    await unlock()
    const owner = (await opened.auth.listUsers()).find((user) => user.role === "owner")!
    // Locks just before the save's transaction starts: after its first look at the lock, as if it had to wait.
    const kysely = new Proxy(db.kysely, {
      get(target, key) {
        if (key === "transaction")
          return () => ({
            execute: async (work: (trx: unknown) => Promise<unknown>) => {
              await setLock(db, true, owner.id)
              return target.transaction().execute(work)
            },
          })
        const value = Reflect.get(target, key)
        return typeof value === "function" ? value.bind(target) : value
      },
    })
    const control = createSchemaControl({ db: { ...db, kysely }, auth: opened.auth, current: () => start, switchTo: () => {} })
    const input = { schema: withSummary, base: await revision(), allowDestructive: false, losses: [] }
    await expect(control.save(input, owner.id)).rejects.toMatchObject({ code: "locked" })
    expect(await listRevisions(db.kysely, db.kind)).toHaveLength(1)
    expect((await send(opened.app, "GET", "schema", { token: opened.tokens.read })).body.data).toEqual(start)
  })

  test("check returns the plan without changing anything", async () => {
    const { db, as, revision, revisions, notes } = await setUp()
    await notes(3)
    const count = await revisions()
    const before = await dump(db)
    const { status, body } = await as("POST", "schema/check", { schema: withoutNote, base: await revision() })
    expect(status).toBe(200)
    expect(body.data).toEqual({
      changes: [expect.stringContaining("note")],
      losses: [{ path: "collections.posts.fields.note", message: "will be deleted", entries: 3 }],
      blocked: [],
      warnings: [],
    })
    expect(body.data.losses[0].entries).toBe(3)
    expect(await revisions()).toBe(count)
    expect(await dump(db)).toEqual(before)
    // It also checks the base, even while locked.
    const stale = await as("POST", "schema/check", { schema: withoutNote, base: "r_old" })
    expect([stale.status, stale.body.error.code]).toEqual([409, "stale"])
  })

  test("save applies as a live revision and the API serves the new field at once", async () => {
    const { db, as, save, revision, opened, unlock } = await setUp()
    await unlock()
    const { status, body } = await save({ schema: withSummary, base: await revision() })
    expect(status).toBe(200)
    expect(body.data.changes).toEqual([expect.stringContaining("summary")])
    expect((await as("GET", "schema")).body.data.collections.posts.fields.summary).toEqual({ id: "f_summary", type: "text" })
    const newest = (await listRevisions(db.kysely, db.kind)).at(-1)!
    expect(newest.source).toBe("live")
    expect((await as("GET", "schema/state")).body.data).toMatchObject({ schema: withSummary, revision: newest.id })
    const created = await send(opened.app, "POST", "content/posts", { token: opened.tokens.write, body: { summary: "Short" } })
    expect([created.status, created.body.data.summary]).toEqual([201, "Short"])
  })

  test("save with an old base answers stale", async () => {
    const { db, save, revision, unlock } = await setUp()
    await unlock()
    const base = await revision()
    expect((await save({ schema: withSummary, base })).status).toBe(200)
    const before = await dump(db)
    for (const old of [base, null]) {
      const { status, body } = await save({ schema: start, base: old })
      expect([status, body.error.code]).toEqual([409, "stale"])
    }
    expect(await dump(db)).toEqual(before)
  })

  test("save fills in missing ids", async () => {
    const { db, as, save, revision, unlock } = await setUp()
    await unlock()
    const schema = {
      collections: {
        ...start.collections,
        events: { fields: { name: { type: "text" } } },
      },
    }
    expect((await save({ schema, base: await revision() })).status).toBe(200)
    const saved: any = (await listRevisions(db.kysely, db.kind)).at(-1)!.schema
    expect(saved.collections.events.id).toMatch(/^c_[a-z0-9]{6}$/)
    expect(saved.collections.events.fields.name.id).toMatch(/^f_[a-z0-9]{6}$/)
    expect((await as("GET", "schema")).body.data.collections.events).toEqual(saved.collections.events)
  })

  test("save refuses when losses grew since the summary", async () => {
    const { db, as, save, revision, notes, opened, unlock } = await setUp()
    await unlock()
    await notes(2)
    const base = await revision()
    const summary = (await as("POST", "schema/check", { schema: withoutNote, base })).body.data
    expect(summary.losses).toEqual([expect.objectContaining({ entries: 2 })])
    await notes(1)
    const before = await dump(db)
    const { status, body } = await save({ schema: withoutNote, base, allowDestructive: true, losses: summary.losses })
    expect([status, body.error.code]).toEqual([409, "losses_changed"])
    expect(body.error.plan.losses).toEqual([expect.objectContaining({ path: "collections.posts.fields.note", entries: 3 })])
    expect(await dump(db)).toEqual(before)
    expect(await opened.store.count("posts", { stage: "draft" })).toBe(3)

    // A loss that wasn't in the summary at all is refused too.
    const other = await save({ schema: withoutNote, base, allowDestructive: true, losses: [] })
    expect(other.body.error.code).toBe("losses_changed")
    // With the new summary it goes through.
    const saved = await save({ schema: withoutNote, base, allowDestructive: true, losses: body.error.plan.losses })
    expect(saved.status).toBe(200)
    expect((await as("GET", "schema")).body.data).toEqual(withoutNote)
  })

  test("destructive save needs allowDestructive", async () => {
    const { db, save, revision, notes, unlock } = await setUp()
    await unlock()
    await notes(1)
    const base = await revision()
    const before = await dump(db)
    const losses = [{ path: "collections.posts.fields.note", message: "will be deleted", entries: 1 }]
    const { status, body } = await save({ schema: withoutNote, base, losses })
    expect([status, body.error.code]).toEqual([409, "destructive"])
    expect(body.error.plan).toEqual({ changes: [expect.any(String)], losses, blocked: [], warnings: [] })
    expect(await dump(db)).toEqual(before)
    expect((await save({ schema: withoutNote, base, allowDestructive: true, losses })).status).toBe(200)
  })

  test("blocked save answers blocked with the plan", async () => {
    const { save, revision, opened, unlock } = await setUp()
    await unlock()
    for (const title of ["Same", "Same"]) await opened.store.create("posts", { title })
    const unique = structuredClone(start) as any
    unique.collections.posts.fields.title.unique = true
    const { status, body } = await save({ schema: unique, base: await revision(), allowDestructive: true, losses: [] })
    expect([status, body.error.code]).toEqual([409, "blocked"])
    expect(body.error.plan.blocked).toEqual([expect.objectContaining({ path: "collections.posts.fields.title" })])
  })

  test("invalid schema answers 422 with issues", async () => {
    const { db, as, revision, unlock } = await setUp()
    await unlock()
    const before = await dump(db)
    const broken = { collections: { posts: { id: "c_posts", fields: { title: { id: "f_title", type: "colour" } } } } }
    for (const [method, path, body] of [
      ["POST", "schema/check", { schema: broken, base: await revision() }],
      ["PUT", "schema", { schema: broken, base: await revision(), allowDestructive: false, losses: [] }],
    ] as const) {
      const answer = await as(method, path, body)
      expect([answer.status, answer.body.error.code]).toEqual([422, "invalid"])
      expect(answer.body.error.issues).toEqual([expect.objectContaining({ path: expect.stringContaining("collections.posts.fields.title") })])
    }
    for (const body of [{}, { schema: start }, { schema: "x", base: null }, { schema: start, base: 1 }, { schema: start, base: null, losses: [{}] }]) {
      const answer = await as("PUT", "schema", body)
      expect([JSON.stringify(body), answer.status, answer.body.error.code]).toEqual([JSON.stringify(body), 422, "invalid"])
    }
    expect(await dump(db)).toEqual(before)
  })

  test("lock and unlock in dev answer conflict", async () => {
    const { db, opened } = await setUp()
    const file: SchemaFileLink = {
      path: "/project/powcket.schema.ts",
      exclusive: (work) => work(),
      appliedText: () => "",
      pendingText: () => null,
      wrote: () => {},
    }
    const schemaControl = createSchemaControl({ db, auth: opened.auth, current: () => start, switchTo: () => {}, file })
    const app = createApp({ ...opened.options, schemaControl })
    for (const path of ["schema/lock", "schema/unlock"]) {
      const { status, body } = await send(app, "POST", path, { cookie: opened.cookies.owner })
      expect([path, status, body.error]).toEqual([
        path,
        409,
        { code: "conflict", message: "There is no lock in development. The schema file is the record.", issues: [] },
      ])
    }
    const state = (await send(app, "GET", "schema/state", { cookie: opened.cookies.owner })).body.data
    expect(state).toMatchObject({ mode: "dev", file: file.path, lock: null })
  })

  test("state in dev gives no revision while the newest one isn't the schema being served", async () => {
    const { db, opened, revision } = await setUp()
    let served = start
    const file: SchemaFileLink = {
      path: "/project/powcket.schema.ts",
      exclusive: (work) => work(),
      appliedText: () => "",
      pendingText: () => null,
      wrote: () => {},
    }
    const schemaControl = createSchemaControl({ db, auth: opened.auth, current: () => served, switchTo: () => {}, file })
    const app = createApp({ ...opened.options, schemaControl })
    const state = async () => (await send(app, "GET", "schema/state", { cookie: opened.cookies.owner })).body.data
    expect(await state()).toMatchObject({ schema: start, revision: await revision() })

    // A hand edit has been applied to the database, but the server hasn't switched to it yet.
    await applySchema(db, withSummary, { source: "file" })
    const between = await state()
    expect(between).toMatchObject({ schema: start, revision: null })
    const check = await send(app, "POST", "schema/check", {
      cookie: opened.cookies.owner,
      body: { schema: between.schema, base: between.revision },
    })
    expect(check.body.error).toMatchObject({ code: "stale" })

    served = withSummary
    expect(await state()).toMatchObject({ schema: withSummary, revision: await revision() })
  })

  test("a save in dev says whether the file changed unseen or holds edits that weren't applied", async () => {
    const { db, opened, revision } = await setUp()
    const folder = await mkdtemp(join(tmpdir(), "powcket-"))
    try {
      const path = join(folder, "powcket.schema.ts")
      await writeFile(path, "edited")
      let pending: string | null = null
      const file: SchemaFileLink = {
        path,
        exclusive: (work) => work(),
        appliedText: () => "applied",
        pendingText: () => pending,
        wrote: () => {},
      }
      const schemaControl = createSchemaControl({ db, auth: opened.auth, current: () => start, switchTo: () => {}, file })
      const app = createApp({ ...opened.options, schemaControl })
      const save = async () =>
        (
          await send(app, "PUT", "schema", {
            cookie: opened.cookies.owner,
            body: { schema: withSummary, base: await revision(), allowDestructive: false, losses: [] },
          })
        ).body.error
      const before = await dump(db)
      expect(await save()).toMatchObject({
        code: "file_changed",
        message: "The schema file changed on disk. Reload to see the latest version.",
      })
      pending = "edited"
      expect(await save()).toMatchObject({
        code: "file_changed",
        message:
          "powcket.schema.ts has changes that haven't been applied yet. Answer the question in the terminal or fix the file, then try again.",
      })
      expect(await dump(db)).toEqual(before)
    } finally {
      await rm(folder, { recursive: true })
    }
  })
})
