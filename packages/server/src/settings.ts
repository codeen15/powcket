import type { Kysely } from "kysely"
import { SETTINGS } from "./migrate/lock.ts"

/** A setting of this powcket, or null if it was never set. */
export async function readSetting<T = string>(db: Kysely<any>, key: string): Promise<T | null> {
  const row = await db.selectFrom(SETTINGS).select("value").where("key", "=", key).executeTakeFirst()
  return row ? JSON.parse(row.value) : null
}

/** Null removes it. */
export async function saveSetting(db: Kysely<any>, key: string, input: unknown): Promise<void> {
  if (input === null) return void (await db.deleteFrom(SETTINGS).where("key", "=", key).execute())
  const value = JSON.stringify(input)
  await db
    .insertInto(SETTINGS)
    .values({ key, value })
    .onConflict((conflict) => conflict.column("key").doUpdateSet({ value }))
    .execute()
}

/** The stored value, or the one from `make` that the first copy of the server stored. */
export async function settingOnce(db: Kysely<any>, key: string, make: () => string): Promise<string> {
  const known = await readSetting(db, key)
  if (known !== null) return known
  const value = JSON.stringify(make())
  await db.insertInto(SETTINGS).values({ key, value }).onConflict((conflict) => conflict.column("key").doNothing()).execute()
  return (await readSetting(db, key))!
}
