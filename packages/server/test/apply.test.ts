import { spawn } from "node:child_process"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import type { SchemaDef } from "@powcket/schema"
import { parseSchema } from "@powcket/schema/validate"
import { sql } from "kysely"
import { describe, expect, test } from "vitest"
import { createStore } from "../src/content/store.ts"
import { openDatabase, type Db } from "../src/db/open.ts"
import { applySchema, checkSchema, MigrationError, startSchema } from "../src/migrate/apply.ts"
import { latestRevision, listRevisions } from "../src/migrate/revisions.ts"
import { createTables, createPostgresSchema, describeEachDb, dump } from "./databases.ts"
import { blogSchema } from "./fixtures.ts"

const base: SchemaDef = {
  collections: {
    posts: {
      id: "c_posts",
      fields: { title: { id: "f_title", type: "text" }, note: { id: "f_note", type: "text" } },
    },
  },
}
const edited = (edit: (posts: any, schema: any) => void, from = base): SchemaDef => {
  const schema: any = structuredClone(from)
  edit(schema.collections.posts, schema)
  return schema
}
const addField = (name: string, from = base) =>
  edited((posts) => (posts.fields[name] = { id: `f_${name}`, type: "text" }), from)

const file = (db: Db, schema: SchemaDef, allowDestructive = false) =>
  applySchema(db, schema, { source: "file", allowDestructive })
const live = (db: Db, schema: SchemaDef) => applySchema(db, schema, { source: "live" })
const sources = async (db: Db) => (await listRevisions(db.kysely, db.kind)).map((revision) => revision.source)
const newest = async (db: Db) => (await listRevisions(db.kysely, db.kind)).at(-1)!

/** The MigrationError a call ends with, after checking that it changed nothing. */
async function refusal(db: Db, run: () => Promise<unknown>): Promise<MigrationError> {
  const before = await dump(db)
  const error = await run().then(
    () => new Error("expected a refusal"),
    (reason: unknown) => reason,
  )
  if (!(error instanceof MigrationError)) throw error
  expect(await dump(db)).toEqual(before)
  return error
}

describeEachDb("apply", (open) => {
  // Before previews existed, any text was accepted there.
  for (const old of ["http://www.example.com/posts/{title}", "posts/{title}", "/posts/{renamed}"])
    test(`starts on a database with the preview page "${old}" from an older version`, async () => {
      const withPage = (previewUrl: string, from = base) => edited((posts) => (posts.previewUrl = previewUrl), from)
      const store = (db: Db, source: string, schema: SchemaDef) =>
        db.kysely.updateTable("_schema_revisions").set({ schema: JSON.stringify(schema) }).where("source", "=", source).execute()
      const db = await open()
      await file(db, base)
      await store(db, "file", withPage(old))
      const corrected = withPage("/posts/{title}")
      expect((await checkSchema(db, corrected)).losses).toEqual([])
      expect(await startSchema(db, corrected, {})).toMatchObject({ schema: corrected, behindLive: false })
      expect((await newest(db)).schema).toEqual(corrected)

      // The same in a live edit, which the server then runs on.
      await live(db, addField("more", corrected))
      await store(db, "live", withPage(old, addField("more")))
      const started = await startSchema(db, corrected, {})
      expect(started).toMatchObject({ schema: addField("more"), behindLive: true })
      expect((await latestRevision(db.kysely, db.kind))!.schema).toEqual(addField("more"))
      parseSchema(started.schema)
    })

  test("the first run creates tables and one file revision", async () => {
    const db = await open()
    expect(await listRevisions(db.kysely, db.kind)).toEqual([])
    const plan = await file(db, { ...base, pulledRevision: "r_abcd" })
    expect(plan.changes).toMatchObject([{ kind: "addOwner", owner: { name: "posts" } }])
    expect(await listRevisions(db.kysely, db.kind)).toEqual([
      {
        id: expect.stringMatching(/^r_[a-z0-9]{12}$/),
        seq: 1,
        source: "file",
        schema: base,
        createdAt: expect.stringMatching(/Z$/),
      },
    ])
    await createStore(db, parseSchema(base)).create("posts", { title: "Hi" })
  })

  test("an empty schema can be applied first", async () => {
    const db = await open()
    await file(db, { collections: {} })
    expect(await sources(db)).toEqual(["file"])
    await file(db, base)
    expect(await sources(db)).toEqual(["file", "file"])
  })

  test("applying the same schema again adds nothing", async () => {
    const db = await open()
    await file(db, base)
    const before = await dump(db)
    expect(await file(db, structuredClone(base))).toEqual({ changes: [], losses: [], blocked: [], warnings: [] })
    expect(await dump(db)).toEqual(before)
  })

  test("menu groups are recorded without touching tables, and an unchanged menu is no change", async () => {
    const db = await open()
    await file(db, base)
    await createStore(db, parseSchema(base)).create("posts", { title: "Hi" })
    const { _schema_revisions: _before, ...tables } = await dump(db)
    const grouped: SchemaDef = { ...base, menu: [{ label: "News", items: ["posts"] }] }
    const { changes, losses, warnings } = await file(db, grouped)
    expect({ changes, losses, warnings }).toEqual({ changes: [{ kind: "changeMenu" }], losses: [], warnings: [] })
    expect((await newest(db)).schema).toEqual(grouped)
    const { _schema_revisions: _after, ...tablesAfter } = await dump(db)
    expect(tablesAfter).toEqual(tables)

    const count = (await sources(db)).length
    expect((await file(db, grouped)).changes).toEqual([])
    expect(await sources(db)).toHaveLength(count)
  })

  test("a change to an icon is recorded without touching tables", async () => {
    const db = await open()
    await file(db, base)
    const { _schema_revisions: _before, ...tables } = await dump(db)
    const { changes } = await file(db, edited((posts) => (posts.icon = "star")))
    expect(changes).toMatchObject([{ kind: "changeIcon", owner: { name: "posts" }, from: undefined, to: "star" }])
    expect((await newest(db)).schema.collections.posts!.icon).toBe("star")
    const { _schema_revisions: _after, ...tablesAfter } = await dump(db)
    expect(tablesAfter).toEqual(tables)
  })

  test("a change to a preview page is recorded without touching tables", async () => {
    const db = await open()
    await file(db, base)
    const { _schema_revisions: _before, ...tables } = await dump(db)
    const { changes } = await file(db, edited((posts) => (posts.previewUrl = "/posts/{title}")))
    expect(changes).toMatchObject([{ kind: "changePreview", from: undefined, to: "/posts/{title}" }])
    expect((await newest(db)).schema.collections.posts!.previewUrl).toBe("/posts/{title}")
    const { _schema_revisions: _after, ...tablesAfter } = await dump(db)
    expect(tablesAfter).toEqual(tables)
  })

  test("losing content needs confirmation, and nothing changes without it", async () => {
    const db = await open()
    await file(db, base)
    await createStore(db, parseSchema(base)).create("posts", { title: "Hi" })
    const next = edited((posts) => delete posts.fields.title)
    const error = await refusal(db, () => file(db, next))
    expect(error).toMatchObject({ reason: "destructive", plan: { losses: [{ entries: 1 }] } })
    expect(error.message).toContain("collections.posts.fields.title")
    expect((await checkSchema(db, next)).losses).toEqual(error.plan!.losses)
    await file(db, next, true)
    expect((await newest(db)).schema).toEqual(next)
  })

  test("blocked changes fail even when losing content is allowed", async () => {
    const db = await open()
    await file(db, base)
    const store = createStore(db, parseSchema(base))
    for (let n = 0; n < 2; n++) await store.create("posts", { title: "same", note: "lost" })
    const next = edited((posts) => {
      posts.fields.title.unique = true
      delete posts.fields.note
    })
    const error = await refusal(db, () => file(db, next, true))
    expect(error).toMatchObject({ reason: "blocked", plan: { blocked: [{ entries: 2 }] } })
  })

  test("a file without the live edit is stopped before anything changes", async () => {
    const db = await open()
    await file(db, base)
    await live(db, addField("live"))
    expect(await sources(db)).toEqual(["file", "live"])
    for (const schema of [base, addField("local"), { ...base, pulledRevision: "r_other" }]) {
      expect((await refusal(db, () => file(db, schema, true))).reason).toBe("unpulled")
      expect((await refusal(db, () => checkSchema(db, schema))).reason).toBe("unpulled")
    }
  })

  test("a file that pulled the live edit is accepted, but not once there is a newer one", async () => {
    const db = await open()
    await file(db, base)
    const withLive = addField("live")
    await live(db, withLive)
    const pulledRevision = (await newest(db)).id
    const next = { ...addField("local", withLive), pulledRevision }
    expect((await checkSchema(db, next)).changes).toHaveLength(1)
    await file(db, next)
    await live(db, addField("later", next))
    expect((await refusal(db, () => file(db, next))).reason).toBe("unpulled")
  })

  test("an old branch is still stopped after someone else pulled and deployed", async () => {
    const db = await open()
    await file(db, base)
    const withLive = addField("live")
    await live(db, withLive)
    await file(db, { ...addField("mine", withLive), pulledRevision: (await newest(db)).id })
    expect((await refusal(db, () => file(db, addField("old")))).reason).toBe("unpulled")
  })

  test("a file identical to the live schema is accepted without a pull, and recorded once", async () => {
    const db = await open()
    await file(db, base)
    await live(db, addField("live"))
    expect((await file(db, addField("live"))).changes).toEqual([])
    expect(await sources(db)).toEqual(["file", "live", "file"])
    await file(db, addField("live"))
    expect(await sources(db)).toEqual(["file", "live", "file"])
  })

  test("a deploy that matches the database is still recorded", async () => {
    const db = await open()
    await file(db, base)
    const withLive = addField("live")
    await live(db, withLive)
    const pulled = { ...withLive, pulledRevision: (await newest(db)).id }
    expect((await file(db, pulled)).changes).toEqual([])
    expect(await newest(db)).toMatchObject({ source: "file", schema: withLive })
    expect(await sources(db)).toEqual(["file", "live", "file"])
  })

  test("a plain restart after live edits starts on the live schema", async () => {
    const db = await open()
    await file(db, base)
    const withLive = addField("live")
    await live(db, withLive)
    const before = await dump(db)
    const started = await startSchema(db, structuredClone(base), {})
    expect(started).toEqual({
      plan: { changes: [], losses: [], blocked: [], warnings: [] },
      schema: withLive,
      behindLive: true,
    })
    expect(await dump(db)).toEqual(before)
  })

  test("a restart after pull-and-deploy, then another live edit, still starts", async () => {
    const db = await open()
    await file(db, base)
    await live(db, addField("live"))
    const pulled = { ...addField("live"), pulledRevision: (await newest(db)).id }
    await file(db, pulled)
    const later = addField("later", addField("live"))
    await live(db, later)
    expect(await startSchema(db, pulled, {})).toMatchObject({ schema: later, behindLive: true })
    expect(await sources(db)).toEqual(["file", "live", "file", "live"])
  })

  test("a restart with nothing live after the file starts on the file", async () => {
    const db = await open()
    const first = await startSchema(db, base, {})
    expect(first).toMatchObject({ plan: { changes: [{ kind: "addOwner" }] }, schema: base, behindLive: false })
    expect(await startSchema(db, base, {})).toMatchObject({ plan: { changes: [] }, schema: base, behindLive: false })
    expect(await sources(db)).toEqual(["file"])
  })

  test("a deploy with its own changes is refused until pulled", async () => {
    const db = await open()
    await file(db, base)
    await live(db, addField("live"))
    const deploy = () => startSchema(db, addField("local"), { allowDestructive: true })
    expect((await refusal(db, deploy)).reason).toBe("unpulled")
  })

  test("rolling back to an older file is refused", async () => {
    const db = await open()
    await file(db, base)
    await live(db, addField("live"))
    const pulled = { ...addField("live"), pulledRevision: (await newest(db)).id }
    await file(db, pulled)
    await live(db, addField("later", addField("live")))
    expect((await refusal(db, () => startSchema(db, base, {}))).reason).toBe("unpulled")
  })

  test("powcket check still fails while live edits are unpulled", async () => {
    const db = await open()
    await file(db, base)
    await live(db, addField("live"))
    expect((await refusal(db, () => checkSchema(db, base))).reason).toBe("unpulled")
    expect((await checkSchema(db, addField("other"), "live")).changes).toHaveLength(2)
  })

  test("latestRevision reads the newest revision", async () => {
    const db = await open()
    expect(await latestRevision(db.kysely, db.kind)).toBeNull()
    await file(db, base)
    await live(db, addField("live"))
    const { id, schema } = await newest(db)
    expect(await latestRevision(db.kysely, db.kind)).toEqual({ id, schema })
  })

  test("a table powcket didn't create is never taken over", async () => {
    const db = await open()
    await createTables(db, parseSchema(base)) // what milestone 1 left behind: tables without revisions
    for (const run of [() => file(db, base, true), () => checkSchema(db, base)]) {
      const error = await refusal(db, run)
      expect(error.reason).toBe("unsupported")
      expect(error.message).toContain('"posts"')
    }
    await file(db, { collections: {} })
    const renamed: SchemaDef = { collections: { notes: { id: "c_notes", fields: {} } } }
    await file(db, renamed)
    const ontoPosts: SchemaDef = { collections: { posts: { id: "c_notes", fields: {} } } }
    expect((await refusal(db, () => file(db, ontoPosts))).reason).toBe("unsupported")
  })

  test("a rename that only changes case is not mistaken for someone else's table", async () => {
    const db = await open()
    await file(db, base)
    const { posts } = base.collections
    expect((await file(db, { collections: { poSts: posts! } })).changes).toHaveLength(1)
  })

  test("content can't change between looking for losses and deleting it", async () => {
    const queries: string[] = []
    const db = await open({ log: (event) => void queries.push(event.query.sql) })
    if (db.kind === "sqlite") return // the schema lock already stops every other writer
    await file(db, base)
    queries.length = 0
    await file(db, edited((posts) => delete posts.fields.note))
    const locked = queries.findIndex((query) => query.startsWith('lock table "posts"'))
    expect(locked).toBeGreaterThan(-1)
    expect(locked).toBeLessThan(queries.findIndex((query) => query.includes('from "posts"')))
  })

  test("checking an empty database leaves it empty", async () => {
    const db = await open()
    expect((await checkSchema(db, base)).changes).toHaveLength(1)
    expect(await dump(db)).toEqual({})
  })
})

describe("several processes starting together", () => {
  const child = join(import.meta.dirname, "apply-process.ts")
  const run = (url: string) =>
    new Promise<string>((resolve) => {
      const process = spawn("node", [child, url], { stdio: ["ignore", "pipe", "pipe"] })
      let output = ""
      process.stdout.on("data", (data) => (output += data))
      process.stderr.on("data", (data) => (output += data))
      process.on("close", () => resolve(output.trim()))
    })
  async function startTogether(url: string) {
    expect(await Promise.all(Array.from({ length: 4 }, () => run(url)))).toEqual(Array(4).fill("applied"))
    const db = openDatabase(url)
    expect((await listRevisions(db.kysely, db.kind)).map((revision) => revision.schema)).toEqual([blogSchema])
    await db.close()
  }

  test("sqlite", { timeout: 30_000 }, async () => {
    const folder = await mkdtemp(join(tmpdir(), "powcket-"))
    await startTogether(join(folder, "new", "data.db"))
    await rm(folder, { recursive: true })
  })

  test.runIf(process.env.TEST_DATABASE_URL)("postgres", { timeout: 30_000 }, async () => {
    const { url, drop } = await createPostgresSchema(process.env.TEST_DATABASE_URL!)
    await startTogether(url)
    await drop()
  })
})

test.runIf(process.env.TEST_DATABASE_URL)("an entry being written during a deploy is not lost", async () => {
  const { url, drop } = await createPostgresSchema(process.env.TEST_DATABASE_URL!)
  const [db, other] = [openDatabase(url), openDatabase(url)]
  await file(db, base)

  const now = new Date().toISOString()
  const writing = await other.kysely.startTransaction().execute()
  const row = { id: "1", stage: "draft", version: 1, createdAt: now, updatedAt: now, note: "Keep me" }
  await writing.insertInto("posts").values(row).execute()
  const deploy = file(db, edited((posts) => delete posts.fields.note)).catch((error: unknown) => error)
  await expect
    .poll(async () => {
      const waiting = sql`select 1 from pg_locks where not granted and relation = 'posts'::regclass`
      return (await waiting.execute(other.kysely)).rows.length
    })
    .toBe(1)
  await writing.commit().execute()

  expect(await deploy).toMatchObject({ reason: "destructive" })
  expect(await other.kysely.selectFrom("posts").select("note").execute()).toEqual([{ note: "Keep me" }])
  await other.close()
  await db.close()
  await drop()
})
