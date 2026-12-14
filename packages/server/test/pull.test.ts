import type { SchemaDef } from "@powcket/schema"
import { sameSchema, SchemaError } from "@powcket/schema/validate"
import { expect, test } from "vitest"
import type { Db } from "../src/db/open.ts"
import { applySchema, checkSchema } from "../src/migrate/apply.ts"
import { pullSchema } from "../src/migrate/pull.ts"
import { listRevisions } from "../src/migrate/revisions.ts"
import { describeEachDb } from "./databases.ts"

const base: SchemaDef = {
  collections: { posts: { id: "c_posts", fields: { title: { id: "f_title", type: "text" } } } },
}
const add = (schema: SchemaDef, name: string, id = `f_${name}`): SchemaDef => {
  const next: any = structuredClone(schema)
  next.collections.posts.fields[name] = { id, type: "text" }
  return next
}
const rename = (schema: SchemaDef, name: string): SchemaDef => {
  const next: any = structuredClone(schema)
  const { title, ...rest } = next.collections.posts.fields
  next.collections.posts.fields = { [name]: title, ...rest }
  return next
}

const file = (db: Db, schema: SchemaDef) => applySchema(db, schema, { source: "file" })
const live = (db: Db, schema: SchemaDef) => applySchema(db, schema, { source: "live" })
const newestId = async (db: Db) => (await listRevisions(db.kysely, db.kind)).at(-1)!.id
const fieldsOf = (schema: SchemaDef) => Object.keys(schema.collections.posts!.fields)

describeEachDb("pull", (open) => {
  test("brings in live edits and marks the file", async () => {
    const db = await open()
    await file(db, base)
    await live(db, add(base, "one"))
    await live(db, add(add(base, "one"), "two"))
    const result = (await pullSchema(db, base))!
    expect(result.conflicts).toEqual([])
    expect(result.changes).toMatchObject([
      { kind: "addField", field: { name: "one" } },
      { kind: "addField", field: { name: "two" } },
    ])
    expect(result.schema.pulledRevision).toBe(await newestId(db))
    expect(sameSchema(result.schema, add(add(base, "one"), "two"))).toBe(true)
    expect((await file(db, result.schema)).changes).toEqual([])
  })

  test("brings in a preview page that was set live", async () => {
    const db = await open()
    await file(db, base)
    const edited: any = structuredClone(base)
    edited.collections.posts.previewUrl = "/posts/{title}"
    await live(db, edited)
    const { schema, changes } = (await pullSchema(db, base))!
    expect(changes).toMatchObject([{ kind: "changePreview", owner: { name: "posts" }, to: "/posts/{title}" }])
    expect(schema.collections.posts!.previewUrl).toBe("/posts/{title}")
  })

  test("brings in menu groups made live, and asks when the file has others", async () => {
    const db = await open()
    const menu = (label: string): SchemaDef => ({ ...base, menu: [{ label, icon: "newspaper", items: ["posts"] }] })
    await file(db, base)
    await live(db, menu("News"))
    const { schema, changes, conflicts } = (await pullSchema(db, base))!
    expect({ changes, conflicts }).toEqual({ changes: [{ kind: "changeMenu" }], conflicts: [] })
    expect(schema.menu).toEqual(menu("News").menu)

    const both = (await pullSchema(db, menu("Stories")))!
    expect(both.conflicts).toEqual([{ path: "menu", live: menu("News").menu, local: menu("Stories").menu }])
    expect((await pullSchema(db, menu("Stories"), "live"))!.schema.menu).toEqual(menu("News").menu)
    expect((await pullSchema(db, menu("Stories"), "local"))!.schema.menu).toEqual(menu("Stories").menu)
  })

  test("keeps local changes that aren't deployed yet", async () => {
    const db = await open()
    await file(db, base)
    await live(db, rename(base, "headline"))
    const { schema } = (await pullSchema(db, add(base, "local")))!
    expect(fieldsOf(schema)).toEqual(["headline", "local"])
    expect((await checkSchema(db, schema)).changes).toMatchObject([{ kind: "addField", field: { name: "local" } }])
  })

  test("returns null when there is nothing new", async () => {
    const db = await open()
    expect(await pullSchema(db, base)).toBeNull()
    await file(db, base)
    expect(await pullSchema(db, add(base, "local"))).toBeNull()
    await live(db, add(base, "one"))
    const { schema } = (await pullSchema(db, base))!
    expect(await pullSchema(db, schema)).toBeNull()
    await file(db, add(schema, "mine"))
    expect(await pullSchema(db, schema)).toBeNull()
  })

  test("only brings in edits made since the last pull", async () => {
    const db = await open()
    await file(db, base)
    await live(db, add(base, "one"))
    const first = (await pullSchema(db, base))!.schema
    const { one: _one, ...fields } = first.collections.posts!.fields
    const withoutOne: SchemaDef = { ...first, collections: { posts: { id: "c_posts", fields } } }
    await live(db, add(add(base, "one"), "two"))
    // "one" was removed locally after the first pull, so it must not come back.
    const second = (await pullSchema(db, withoutOne))!
    expect(second.conflicts).toEqual([])
    expect(fieldsOf(second.schema)).toEqual(["title", "two"])
    expect(second.schema.pulledRevision).toBe(await newestId(db))
  })

  test("an old branch gets the edits a teammate already pulled and deployed", async () => {
    const db = await open()
    await file(db, base)
    await live(db, add(base, "one"))
    const teammate = (await pullSchema(db, base))!.schema
    await file(db, add(teammate, "mine"))
    const { schema } = (await pullSchema(db, add(base, "old")))!
    expect(fieldsOf(schema)).toEqual(["title", "old", "one", "mine"])
    expect((await checkSchema(db, schema)).changes).toMatchObject([{ field: { name: "old" } }])
  })

  test("a marker from another database counts as no marker", async () => {
    const db = await open()
    await file(db, base)
    await live(db, add(base, "one"))
    const result = (await pullSchema(db, { ...base, pulledRevision: "r_elsewhere" }))!
    expect(fieldsOf(result.schema)).toEqual(["title", "one"])
  })

  test("reports conflicts and settles them with prefer", async () => {
    const db = await open()
    await file(db, base)
    await live(db, rename(base, "headline"))
    const local = rename(base, "name")
    const result = (await pullSchema(db, local))!
    expect(result).toMatchObject({
      conflicts: [{ path: "collections.posts.fields.name", live: { name: "headline" }, local: { name: "name" } }],
      changes: [],
    })
    expect(fieldsOf((await pullSchema(db, local, "live"))!.schema)).toEqual(["headline"])
    const kept = (await pullSchema(db, local, "local"))!
    expect(fieldsOf(kept.schema)).toEqual(["name"])
    expect((await file(db, kept.schema)).changes).toMatchObject([{ kind: "renameField", from: "headline" }])
  })

  test("two fields with the same name are reported, not merged", async () => {
    const db = await open()
    await file(db, base)
    await live(db, add(base, "extra", "f_live"))
    await expect(pullSchema(db, add(base, "extra", "f_local"))).rejects.toThrow(SchemaError)
    await expect(pullSchema(db, add(base, "extRa", "f_local"))).rejects.toThrow(SchemaError)
  })

  test("pulls into a file for a database that only has live edits", async () => {
    const db = await open()
    await live(db, base)
    expect(fieldsOf((await pullSchema(db, { collections: {} }))!.schema)).toEqual(["title"])
  })
})
