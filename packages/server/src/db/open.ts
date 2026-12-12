import { Kysely, PostgresDialect, type LogConfig } from "kysely"
import pg from "pg"
import { sqliteDialect } from "./sqlite.ts"

// Tables come from the user's schema at runtime, so their columns can't be typed here.
export type Db = { kysely: Kysely<any>; kind: "sqlite" | "postgres"; close(): Promise<void> }

/** Opens Postgres for a postgres:// address. Anything else is a SQLite file path or ":memory:". */
export function openDatabase(url: string, options: { log?: LogConfig } = {}): Db {
  const scheme = /^([a-z][a-z0-9+.-]*):\/\//i.exec(url)?.[1]?.toLowerCase()
  if (scheme === "postgres" || scheme === "postgresql") {
    const pool = new pg.Pool({ connectionString: url })
    // Without listeners, losing a connection would stop the whole process. The pool only reports idle
    // ones, so connections in use need their own. The query that was running still fails as usual.
    const report = (error: Error) => console.error("Lost a Postgres connection:", error.message)
    pool.on("error", report)
    pool.on("connect", (client) => client.on("error", report))
    const kysely = new Kysely<any>({ dialect: new PostgresDialect({ pool }), log: options.log })
    return { kysely, kind: "postgres", close: () => kysely.destroy() }
  }
  if (scheme) throw new Error(`Unsupported database address "${scheme}://". Use postgres:// or a SQLite file path.`)

  const dialect = sqliteDialect(url)
  const kysely = new Kysely<any>({ dialect, log: options.log })
  return { kysely, kind: "sqlite", close: () => kysely.destroy() }
}
