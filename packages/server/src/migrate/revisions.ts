import type { SchemaDef } from "@powcket/schema"
import { randomCharacters, withoutWrongPreviews, type ParsedSchema } from "@powcket/schema/validate"
import { sql, type Kysely } from "kysely"
import type { Db } from "../db/open.ts"
import { tableExists } from "../db/tables.ts"

// Names in a schema start with a letter, so this can't clash with one.
const TABLE = "_schema_revisions"
const POSTGRES_LOCK = 727001
const STORAGE_VERSION = 1

/** A schema that was applied, from the file or from a live edit in production. */
export type Revision = { id: string; seq: number; source: "file" | "live"; schema: SchemaDef; createdAt: string }

const read = (stored: string): SchemaDef => withoutWrongPreviews(JSON.parse(stored))

/** Every applied schema, oldest first. Empty for a new database. */
export async function listRevisions(db: Kysely<any>, kind: Db["kind"]): Promise<Revision[]> {
  if (!(await tableExists(db, kind, TABLE))) return []
  const rows = await db.selectFrom(TABLE).selectAll().orderBy("seq").execute()
  return rows.map(({ id, seq, source, schema, createdAt }) => ({ id, seq, source, schema: read(schema), createdAt }))
}

/** The newest applied schema, reading only its row. Null for a new database. */
export async function latestRevision(
  db: Kysely<any>,
  kind: Db["kind"],
): Promise<{ id: string; schema: SchemaDef } | null> {
  if (!(await tableExists(db, kind, TABLE))) return null
  const row = await db.selectFrom(TABLE).select(["id", "schema"]).orderBy("seq", "desc").limit(1).executeTakeFirst()
  return row ? { id: row.id, schema: read(row.schema) } : null
}

export async function addRevision(
  trx: Kysely<any>,
  source: Revision["source"],
  { pulledRevision: _marker, ...schema }: SchemaDef,
): Promise<void> {
  await trx.schema
    .createTable(TABLE)
    .ifNotExists()
    .addColumn("id", "text", (column) => column.primaryKey())
    .addColumn("seq", "integer", (column) => column.notNull().unique())
    .addColumn("source", "text", (column) => column.notNull())
    .addColumn("schema", "text", (column) => column.notNull())
    .addColumn("createdAt", "text", (column) => column.notNull())
    .execute()
  const last = await trx.selectFrom(TABLE).select("seq").orderBy("seq", "desc").limit(1).executeTakeFirst()
  await trx
    .insertInto(TABLE)
    .values({
      id: `r_${randomCharacters(12)}`,
      seq: (last?.seq ?? 0) + 1,
      source,
      schema: JSON.stringify(schema),
      createdAt: new Date().toISOString(),
    })
    .execute()
}

/** Makes other processes wait until this transaction ends. Must be the first thing it does. */
export async function lockSchema(trx: Kysely<any>, kind: Db["kind"]): Promise<void> {
  if (kind === "postgres") await sql`select pg_advisory_xact_lock(${sql.lit(POSTGRES_LOCK)})`.execute(trx)
  // Any write takes SQLite's only write lock. Reading first could fail instead of waiting.
  else await sql`pragma user_version = ${sql.lit(STORAGE_VERSION)}`.execute(trx)
}

/**
 * Stops other connections from writing entries until this transaction ends, so that nothing is added after
 * checking what a migration would delete. Reading still works. Links are only written along with their entry.
 */
export async function lockContent(trx: Kysely<any>, kind: Db["kind"], schema: ParsedSchema): Promise<void> {
  if (kind === "sqlite" || schema.entities.size === 0) return // `lockSchema` already stops every writer in SQLite
  const tables = [...schema.entities.keys()].map((name) => sql.table(name))
  await sql`lock table ${sql.join(tables)} in exclusive mode`.execute(trx)
}
