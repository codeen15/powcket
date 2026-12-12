import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { expect, test } from "vitest"
import { openDatabase, type Db } from "../src/db/open.ts"
import { createTables } from "../src/db/tables.ts"
import { describeEachDb } from "./databases.ts"
import { blog } from "./fixtures.ts"

const now = "2026-01-01T00:00:00.000Z"
const row = (id: string, stage: string, values: object = {}) => ({
  id,
  stage,
  version: 1,
  createdAt: now,
  updatedAt: now,
  ...values,
})
const insert = (db: Db, table: string, values: object) => db.kysely.insertInto(table).values(values).execute()

describeEachDb("tables", (open) => {
  test("creates tables twice without error", async () => {
    const db = await open()
    await createTables(db, blog)
    await createTables(db, blog)
    await insert(db, "posts", row("1", "draft", { rating: 1.5 }))
    await insert(db, "posts__tags", { source_id: "1", stage: "draft", target_id: "t", position: 0 })
    await insert(db, "siteSettings", row("singleton", "draft"))
    expect(await db.kysely.selectFrom("posts").select("rating").execute()).toEqual([{ rating: 1.5 }])
  })

  test("the same id can exist once per stage", async () => {
    const db = await open()
    await createTables(db, blog)
    await insert(db, "pages", row("1", "draft"))
    await insert(db, "pages", row("1", "published"))
    await expect(insert(db, "pages", row("1", "draft"))).rejects.toThrow()
  })

  test.each([
    ["posts", "slug"],
    ["tags", "name"],
  ])("unique applies within a stage only: %s.%s", async (table, column) => {
    const db = await open()
    await createTables(db, blog)
    await insert(db, table, row("1", "draft", { [column]: "x" }))
    await insert(db, table, row("1", "published", { [column]: "x" }))
    await insert(db, table, row("2", "draft"))
    await insert(db, table, row("3", "draft"))
    await expect(insert(db, table, row("4", "draft", { [column]: "x" }))).rejects.toThrow()
  })

  test("sorts text identically", async () => {
    const db = await open()
    await createTables(db, blog)
    for (const title of ["b", "B", "a", "É", "_"]) await insert(db, "pages", row(title, "draft", { title }))
    const rows = await db.kysely.selectFrom("pages").select("title").orderBy("title").execute()
    expect(rows.map((r) => r.title)).toEqual(["B", "_", "a", "b", "É"])
  })

  test("a failed transaction leaves nothing behind", async () => {
    const db = await open()
    await createTables(db, blog)
    const failing = db.kysely.transaction().execute(async (trx) => {
      await trx.insertInto("pages").values(row("1", "draft")).execute()
      throw new Error("stop")
    })
    await expect(failing).rejects.toThrow("stop")
    expect(await db.kysely.selectFrom("pages").selectAll().execute()).toEqual([])
  })
})

test("creates missing parent folders and reopens the file with its data", async () => {
  const folder = await mkdtemp(join(tmpdir(), "powcket-"))
  const path = join(folder, "a", "b", "data.db")
  const first = openDatabase(path)
  await createTables(first, blog)
  await insert(first, "pages", row("1", "draft"))
  await first.close()
  const second = openDatabase(path)
  await createTables(second, blog)
  expect(await second.kysely.selectFrom("pages").select("id").execute()).toEqual([{ id: "1" }])
  await second.close()
  await rm(folder, { recursive: true })
})

test("rejects database addresses it doesn't support", () => {
  expect(() => openDatabase("mysql://localhost/x")).toThrow(/mysql/)
})
