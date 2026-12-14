import type { Kysely } from "kysely"

// Names in a schema start with a letter, so these can't clash with one.
export const RELEASES = "_releases"
export const RELEASE_ITEMS = "_release_items"

/**
 * Creates the tables for releases: named groups of entries that go live together. `active` is 1 until a release is
 * published, and null from then on. Nulls never clash, so the unique indexes only hold for releases that can change:
 * a name is used once, and an entry is in one release.
 */
export async function createReleaseTables(trx: Kysely<any>): Promise<void> {
  await trx.schema
    .createTable(RELEASES)
    .ifNotExists()
    .addColumn("id", "text", (column) => column.primaryKey())
    .addColumn("name", "text", (column) => column.notNull())
    .addColumn("status", "text", (column) => column.notNull())
    .addColumn("active", "integer")
    .addColumn("publishAt", "text") // when it is scheduled, and still there once it went out that way
    .addColumn("scheduledBy", "text") // as "updatedBy" in content
    .addColumn("publishedAt", "text")
    .addColumn("publishedBy", "text") // null when it went out on schedule
    .addColumn("problems", "text") // JSON, when it failed
    .addColumn("claimId", "text") // while a server is publishing it on schedule
    .addColumn("claimedUntil", "text")
    .addColumn("createdAt", "text", (column) => column.notNull())
    .addColumn("createdBy", "text")
    .execute()
  // Entries are kept by the id of their type, so renaming a collection keeps them.
  await trx.schema
    .createTable(RELEASE_ITEMS)
    .ifNotExists()
    .addColumn("releaseId", "text", (column) => column.notNull())
    .addColumn("entityId", "text", (column) => column.notNull())
    .addColumn("entryId", "text", (column) => column.notNull())
    .addColumn("action", "text", (column) => column.notNull())
    .addColumn("title", "text") // for when the entry is gone
    .addColumn("addedVersion", "integer", (column) => column.notNull())
    .addColumn("publishedVersion", "integer") // of the draft when its release went out, null if it was gone by then
    .addColumn("addedAt", "text", (column) => column.notNull())
    .addColumn("addedBy", "text")
    .addColumn("active", "integer")
    .addPrimaryKeyConstraint("_release_items_pkey", ["releaseId", "entityId", "entryId"])
    .execute()
  await trx.schema.createIndex("_releases_name").ifNotExists().unique().on(RELEASES).columns(["name", "active"]).execute()
  await trx.schema.createIndex("_releases_due").ifNotExists().on(RELEASES).columns(["status", "publishAt"]).execute()
  await trx.schema.createIndex("_release_items_entry").ifNotExists().unique().on(RELEASE_ITEMS).columns(["entityId", "entryId", "active"]).execute()
}
