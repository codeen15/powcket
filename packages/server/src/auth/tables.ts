import type { Db } from "../db/open.ts"
import { TRIES } from "./limiter.ts"
import { SETTINGS } from "../migrate/lock.ts"
import { lockSchema } from "../migrate/revisions.ts"
import { createReleaseTables } from "../releases/tables.ts"

// Names in a schema start with a letter, so these can't clash with one.
export const USERS = "_users"
export const SESSIONS = "_sessions"
export const INVITES = "_invites"
export const TOKENS = "_tokens"
export const FILES = "_files"
export const WEBHOOKS = "_webhooks"
export const WEBHOOK_EVENTS = "_webhook_events"

/**
 * Creates the tables for accounts, tokens, settings, files, webhooks and releases where they don't exist yet.
 * Passwords, session ids, codes and tokens are only ever stored as hashes, in columns that end in "hash". The secret of
 * a webhook is stored as it is, because it signs what is sent.
 */
export async function createAuthTables(db: Db): Promise<void> {
  await db.kysely.transaction().execute(async (trx) => {
    await lockSchema(trx, db.kind)
    await trx.schema
      .createTable(USERS)
      .ifNotExists()
      .addColumn("id", "text", (column) => column.primaryKey())
      .addColumn("email", "text", (column) => column.notNull().unique())
      .addColumn("name", "text", (column) => column.notNull())
      .addColumn("role", "text", (column) => column.notNull())
      .addColumn("passwordHash", "text", (column) => column.notNull().unique())
      .addColumn("createdAt", "text", (column) => column.notNull())
      .execute()
    await trx.schema
      .createTable(SESSIONS)
      .ifNotExists()
      .addColumn("sessionHash", "text", (column) => column.primaryKey())
      .addColumn("userId", "text", (column) => column.notNull())
      .addColumn("expiresAt", "text", (column) => column.notNull())
      .execute()
    await trx.schema
      .createTable(INVITES)
      .ifNotExists()
      .addColumn("id", "text", (column) => column.primaryKey())
      .addColumn("codeHash", "text", (column) => column.notNull().unique())
      .addColumn("role", "text", (column) => column.notNull())
      .addColumn("createdAt", "text", (column) => column.notNull())
      .addColumn("expiresAt", "text") // null for setup codes, which work until there is an owner
      .addColumn("createdBy", "text") // null when made in the terminal
      .execute()
    await trx.schema
      .createTable(TOKENS)
      .ifNotExists()
      .addColumn("id", "text", (column) => column.primaryKey())
      .addColumn("tokenHash", "text", (column) => column.notNull().unique())
      .addColumn("name", "text", (column) => column.notNull())
      .addColumn("scope", "text", (column) => column.notNull())
      .addColumn("ending", "text", (column) => column.notNull())
      .addColumn("createdAt", "text", (column) => column.notNull())
      .addColumn("lastUsedAt", "text")
      .execute()
    await trx.schema
      .createTable(SETTINGS)
      .ifNotExists()
      .addColumn("key", "text", (column) => column.primaryKey())
      .addColumn("value", "text", (column) => column.notNull()) // JSON
      .execute()
    await trx.schema
      .createTable(FILES)
      .ifNotExists()
      .addColumn("id", "text", (column) => column.primaryKey())
      .addColumn("name", "text", (column) => column.notNull())
      .addColumn("originalName", "text", (column) => column.notNull())
      .addColumn("type", "text", (column) => column.notNull())
      .addColumn("kind", "text", (column) => column.notNull())
      .addColumn("size", "bigint", (column) => column.notNull())
      .addColumn("width", "integer")
      .addColumn("height", "integer")
      .addColumn("alt", "text", (column) => column.notNull())
      .addColumn("thumbnail", "text")
      .addColumn("createdAt", "text", (column) => column.notNull())
      .addColumn("createdBy", "text") // as "updatedBy" in content
      .execute()
    await trx.schema
      .createTable(WEBHOOKS)
      .ifNotExists()
      .addColumn("id", "text", (column) => column.primaryKey())
      .addColumn("name", "text", (column) => column.notNull())
      .addColumn("url", "text", (column) => column.notNull())
      .addColumn("secret", "text", (column) => column.notNull())
      .addColumn("enabled", "integer", (column) => column.notNull())
      .addColumn("createdAt", "text", (column) => column.notNull())
      .addColumn("lastSentAt", "text")
      .addColumn("failingSince", "text")
      .addColumn("problem", "text") // why the last try failed
      .addColumn("attempts", "integer", (column) => column.notNull()) // failed ones in a row
      .addColumn("nextAttemptAt", "text")
      .addColumn("claimedUntil", "text") // while a server is sending
      .addColumn("droppedAt", "text") // when events were last given up on
      .execute()
    // What still has to be sent.
    await trx.schema
      .createTable(WEBHOOK_EVENTS)
      .ifNotExists()
      .addColumn("id", "text", (column) => column.notNull())
      .addColumn("webhookId", "text", (column) => column.notNull())
      .addColumn("data", "text", (column) => column.notNull()) // JSON
      .addColumn("createdAt", "text", (column) => column.notNull())
      .addPrimaryKeyConstraint("_webhook_events_pkey", ["webhookId", "id"])
      .execute()
    // Tries to log in, join or change a password, counted for each window.
    await trx.schema
      .createTable(TRIES)
      .ifNotExists()
      .addColumn("key", "text", (column) => column.primaryKey())
      .addColumn("count", "integer", (column) => column.notNull())
      .addColumn("endsAt", "bigint", (column) => column.notNull()) // milliseconds since 1970
      .execute()
    await trx.schema.createIndex("_tries_ends_at").ifNotExists().on(TRIES).column("endsAt").execute()
    await createReleaseTables(trx)
  })
}
