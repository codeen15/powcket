import type { Kysely } from "kysely"
import type { Auth } from "../auth/auth.ts"
import type { Db } from "../db/open.ts"
import { lockSchema } from "./revisions.ts"

// Names in a schema start with a letter, so this can't clash with one.
export const SETTINGS = "_settings"
const LOCK_KEY = "schemaLock"

/** Whether content types can be changed in the admin in production, and who last locked or unlocked them. */
export type LockState = { locked: boolean; changedBy: { name: string } | null; changedAt: string | null }

type Stored = { locked: boolean; changedBy: string; changedAt: string }

/** Locked until someone unlocks it. Someone who was removed since isn't named. */
export async function readLock(db: Db, auth: Auth): Promise<LockState> {
  const stored = await readStored(db.kysely)
  if (!stored) return { locked: true, changedBy: null, changedAt: null }
  const user = (await auth.listUsers()).find((user) => user.id === stored.changedBy)
  return { locked: stored.locked, changedBy: user ? { name: user.name } : null, changedAt: stored.changedAt }
}

/** Only the flag, so it can be read inside a transaction that holds the schema lock. */
export async function isLocked(db: Kysely<any>): Promise<boolean> {
  return (await readStored(db))?.locked ?? true
}

/** Waits for a schema change in progress, so none can be saved after this returns. */
export async function setLock(db: Db, locked: boolean, userId: string): Promise<void> {
  const value = JSON.stringify({ locked, changedBy: userId, changedAt: new Date().toISOString() } satisfies Stored)
  await db.kysely.transaction().execute(async (trx) => {
    await lockSchema(trx, db.kind)
    await trx
      .insertInto(SETTINGS)
      .values({ key: LOCK_KEY, value })
      .onConflict((conflict) => conflict.column("key").doUpdateSet({ value }))
      .execute()
  })
}

async function readStored(db: Kysely<any>): Promise<Stored | undefined> {
  const row = await db.selectFrom(SETTINGS).select("value").where("key", "=", LOCK_KEY).executeTakeFirst()
  return row && JSON.parse(row.value)
}
