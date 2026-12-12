import { PGlite } from "@electric-sql/pglite"
import { Kysely, PGliteDialect, type LogConfig } from "kysely"
import pg from "pg"
import { afterAll, afterEach, describe } from "vitest"
import { openDatabase, type Db } from "../src/db/open.ts"

export type OpenDb = (options?: { log?: LogConfig }) => Promise<Db>

/**
 * Runs the same tests on SQLite, on Postgres inside this process (PGlite), and on a real Postgres
 * server when TEST_DATABASE_URL is set. `open` returns an empty database, closed after the test.
 * Only use one at a time: opening the next one empties the previous PGlite database.
 */
export function describeEachDb(name: string, fn: (open: OpenDb) => void): void {
  const run = (kind: string, open: OpenDb, cleanUp?: () => Promise<void>) =>
    describe(`${name} (${kind})`, () => {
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
      shared ??= new PGlite()
      await shared.exec("drop schema public cascade; create schema public")
      const kysely = new Kysely<any>({ dialect: new PGliteDialect({ pglite: shared }), log: options?.log })
      return { kysely, kind: "postgres", close: async () => {} }
    },
    async () => shared?.close(),
  )

  const url = process.env.TEST_DATABASE_URL
  if (!url) return
  run("postgres", async (options) => {
    const schema = `test_${crypto.randomUUID().replaceAll("-", "")}`
    const admin = new pg.Client(url)
    await admin.connect()
    await admin.query(`create schema ${schema}`)
    const scoped = new URL(url)
    scoped.searchParams.set("options", `-c search_path=${schema}`)
    const db = openDatabase(scoped.href, options)
    const close = async () => {
      await db.close()
      await admin.query(`drop schema ${schema} cascade`)
      await admin.end()
    }
    return { ...db, close }
  })
}
