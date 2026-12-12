import { mkdirSync } from "node:fs"
import { dirname } from "node:path"
import { DatabaseSync, type SQLInputValue } from "node:sqlite"
import { SqliteDialect, type SqliteDatabase } from "kysely"

/** Connects Kysely to Node's built-in SQLite, so powcket needs no native packages. */
export function sqliteDialect(path: string, readOnly = false): SqliteDialect {
  // Opened on the first query. Kysely only closes databases it has started using.
  return new SqliteDialect({ database: async () => openSqlite(path, readOnly) })
}

function openSqlite(path: string, readOnly: boolean): SqliteDatabase {
  if (path !== ":memory:" && !readOnly) mkdirSync(dirname(path), { recursive: true })
  const raw = new DatabaseSync(path, { readOnly })
  try {
    raw.exec("pragma busy_timeout = 5000")
    if (!readOnly) raw.exec("pragma journal_mode = wal; pragma synchronous = normal")
  } catch (error) {
    raw.close() // the file isn't a database, or is in use by something else
    throw error
  }

  return {
    close: () => raw.close(),
    prepare(sql) {
      const statement = raw.prepare(sql)
      const values = (parameters: readonly unknown[]) => parameters as SQLInputValue[]
      return {
        reader: statement.columns().length > 0,
        all: (parameters) => statement.all(...values(parameters)),
        run: (parameters) => statement.run(...values(parameters)),
        iterate: (parameters) => statement.iterate(...values(parameters)),
      }
    },
  }
}
