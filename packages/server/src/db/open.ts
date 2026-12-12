import { Kysely, PostgresDialect, type LogConfig } from "kysely"
import pg from "pg"
import { existsSync } from "node:fs"
import { sqliteDialect } from "./sqlite.ts"

// Tables come from the user's schema at runtime, so their columns can't be typed here.
export type Db = { kysely: Kysely<any>; kind: "sqlite" | "postgres"; close(): Promise<void> }

export type OpenOptions = {
  log?: LogConfig | undefined
  /** Never changes a SQLite file. Has no effect on Postgres. */
  readOnly?: boolean
}

export function defaultDatabaseUrl(): string {
  return process.env.DATABASE_URL || "./powcket-data/data.db"
}

/** False only for a SQLite file that doesn't exist. Whether a Postgres database exists shows when connecting. */
export function databaseExists(url: string): boolean {
  return schemeOf(url) !== undefined || existsSync(url)
}

/** Opens a database for reading. Unlike `openDatabase`, it never creates a SQLite file. */
export function openExisting(url: string): Db {
  if (!databaseExists(url)) throw new Error(`There is no database at ${url}`)
  return openDatabase(url, { readOnly: true })
}

export function isPostgres(url: string): boolean {
  return ["postgres", "postgresql"].includes(schemeOf(url) ?? "")
}

function schemeOf(url: string): string | undefined {
  return /^([a-z][a-z0-9+.-]*):\/\//i.exec(url)?.[1]?.toLowerCase()
}

/** Opens Postgres for a postgres:// address. Anything else is a SQLite file path or ":memory:". */
export function openDatabase(url: string, options: OpenOptions = {}): Db {
  if (isPostgres(url)) {
    const pool = new pg.Pool({ connectionString: url })
    // Without listeners, losing a connection would stop the whole process. The pool only reports idle
    // ones, so connections in use need their own. The query that was running still fails as usual.
    const report = (error: Error) => console.error("Lost a Postgres connection:", error.message)
    pool.on("error", report)
    pool.on("connect", (client) => client.on("error", report))
    const kysely = new Kysely<any>({ dialect: new PostgresDialect({ pool }), log: options.log })
    return { kysely, kind: "postgres", close: () => kysely.destroy() }
  }
  const scheme = schemeOf(url)
  if (scheme) throw new Error(`Unsupported database address "${scheme}://". Use postgres:// or a SQLite file path.`)

  const dialect = sqliteDialect(url, options.readOnly)
  const kysely = new Kysely<any>({ dialect, log: options.log })
  return { kysely, kind: "sqlite", close: () => kysely.destroy() }
}
