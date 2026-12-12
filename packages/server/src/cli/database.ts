import { sql } from "kysely"
import { openDatabase, openExisting, type Db } from "../db/open.ts"
import { CliError, describeError } from "./output.ts"

/** Runs `work` with a database, after checking that it can be used, and closes it afterwards. */
export async function withDatabase<T>(open: () => Db, work: (db: Db) => Promise<T>): Promise<T> {
  let db: Db | undefined
  try {
    db = open()
    await sql`select 1`.execute(db.kysely)
  } catch (error) {
    await db?.close().catch(() => {})
    const reason = error instanceof AggregateError ? error.errors[0] : error
    throw new CliError(`Can't use the database: ${describeError(new CliError((reason as Error).message))}`)
  }
  try {
    return await work(db)
  } finally {
    await db.close()
  }
}

export const forWriting = (url: string) => () => openDatabase(url)
export const forReading = (url: string) => () => openExisting(url)
