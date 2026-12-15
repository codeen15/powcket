import { PGlite } from "@electric-sql/pglite"
import { Kysely, PGliteDialect, sql, type LogConfig } from "kysely"
import pg from "pg"
import type { ParsedSchema } from "@powcket/schema/validate"
import { afterAll, afterEach, beforeAll, describe } from "vitest"
import { openDatabase, type Db } from "../src/db/open.ts"
import { createEntity } from "../src/db/tables.ts"

export type OpenDb = (options?: { log?: LogConfig }) => Promise<Db>

/**
 * Runs the same tests on SQLite, on Postgres inside this process (PGlite), and on a real Postgres
 * server when TEST_DATABASE_URL is set. `open` returns an empty database, closed after the test.
 * Only use one at a time: opening the next one empties the previous PGlite database.
 */
export function describeEachDb(name: string, fn: (open: OpenDb) => void): void {
  const run = (kind: string, open: OpenDb, hooks: { setUp?: () => Promise<void>; cleanUp?: () => Promise<void> } = {}) =>
    describe(`${name} (${kind})`, () => {
      const { setUp, cleanUp } = hooks
      // Its own time: starting PGlite on a busy CI runner took longer than a whole test may.
      if (setUp) beforeAll(setUp, 120_000)
      let opened: Db[] = []
      afterEach(async () => {
        for (const db of opened) await db.close()
        opened = []
      })
      if (cleanUp) afterAll(cleanUp)
      fn(async (options) => {
        const db = await open(options)
        opened.push(db)
        return db
      })
    })

  run("sqlite", async (options) => openDatabase(":memory:", options))

  let shared: PGlite | undefined
  run(
    "pglite",
    async (options) => {
      shared ??= await PGlite.create()
      await shared.exec("drop schema public cascade; create schema public")
      const kysely = new Kysely<any>({ dialect: new PGliteDialect({ pglite: shared }), log: options?.log })
      return { kysely, kind: "postgres", close: async () => {} }
    },
    {
      setUp: async () => {
        shared ??= await PGlite.create()
      },
      cleanUp: async () => shared?.close(),
    },
  )

  const url = process.env.TEST_DATABASE_URL
  if (!url) return
  run("postgres", async (options) => {
    const { url: scoped, drop } = await createPostgresSchema(url)
    const db = openDatabase(scoped, options)
    const close = async () => {
      await db.close()
      await drop()
    }
    return { ...db, close }
  })
}

/** Makes an empty place on a Postgres server, and an address that only uses that place. */
export async function createPostgresSchema(url: string): Promise<{ url: string; drop(): Promise<void> }> {
  const schema = `test_${crypto.randomUUID().replaceAll("-", "")}`
  const admin = new pg.Client(url)
  await admin.connect()
  await admin.query(`create schema ${schema}`)
  const scoped = new URL(url)
  scoped.searchParams.set("options", `-c search_path=${schema}`)
  const drop = async () => {
    await admin.query(`drop schema ${schema} cascade`)
    await admin.end()
  }
  return { url: scoped.href, drop }
}

/** Every table with its rows, to check that something changed nothing. */
export async function dump(db: Db) {
  const list =
    db.kind === "sqlite"
      ? sql<{ name: string }>`select name from sqlite_master where type = 'table'`
      : sql<{ name: string }>`select tablename as name from pg_tables where schemaname = current_schema()`
  const tables = (await list.execute(db.kysely)).rows.map((table) => table.name).sort()
  const rows = await Promise.all(tables.map((table) => db.kysely.selectFrom(table).selectAll().execute()))
  return Object.fromEntries(tables.map((table, n) => [table, JSON.stringify(rows[n])]))
}

/** Creates a schema's tables directly, for tests that aren't about migrations. */
export async function createTables(db: Db, schema: ParsedSchema): Promise<void> {
  await db.kysely.transaction().execute(async (trx) => {
    for (const entity of schema.entities.values()) await createEntity(trx, db.kind, entity)
  })
}

/** The columns of a table, to check what a migration added. */
export async function columnNames(db: Db, table: string): Promise<string[]> {
  const query =
    db.kind === "sqlite"
      ? sql<{ name: string }>`select name from pragma_table_info(${table})`
      : sql<{ name: string }>`select column_name as name from information_schema.columns where table_schema = current_schema() and table_name = ${table}`
  return (await query.execute(db.kysely)).rows.map((column) => column.name)
}
