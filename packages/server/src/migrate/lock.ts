import type { Auth } from "../auth/auth.ts"
import type { Db } from "../db/open.ts"

// Names in a schema start with a letter, so this can't clash with one.
export const SETTINGS = "_settings"
const LOCK_KEY = "schemaLock"

/** Whether content types can be changed in the admin in production, and who last locked or unlocked them. */
export type LockState = { locked: boolean; changedBy: { name: string } | null; changedAt: string | null }

/** Locked until someone unlocks it. Someone who was removed since isn't named. */
export async function readLock(db: Db, auth: Auth): Promise<LockState> {
  const row = await db.kysely.selectFrom(SETTINGS).select("value").where("key", "=", LOCK_KEY).executeTakeFirst()
  if (!row) return { locked: true, changedBy: null, changedAt: null }
  const { locked, changedBy, changedAt } = JSON.parse(row.value) as { locked: boolean; changedBy: string; changedAt: string }
  const user = (await auth.listUsers()).find((user) => user.id === changedBy)
  return { locked, changedBy: user ? { name: user.name } : null, changedAt }
}

export async function setLock(db: Db, locked: boolean, userId: string): Promise<void> {
  const value = JSON.stringify({ locked, changedBy: userId, changedAt: new Date().toISOString() })
  await db.kysely
    .insertInto(SETTINGS)
    .values({ key: LOCK_KEY, value })
    .onConflict((conflict) => conflict.column("key").doUpdateSet({ value }))
    .execute()
}
