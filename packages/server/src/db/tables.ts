import type { ParsedEntity, ParsedField, ParsedSchema } from "@powcket/schema/validate"
import { sql, type Kysely, type RawBuilder } from "kysely"
import type { Db } from "./open.ts"

type Kind = Db["kind"]

/** True for fields stored in their own table, one row per linked entry, instead of a column. */
export function isManyRelation(field: ParsedField): boolean {
  return field.type === "relation" && field.many === true
}

export function isUnique(field: ParsedField): boolean {
  return field.type === "slug" || ("unique" in field && field.unique === true)
}

/** How a field is stored. Changing a field to another kind of storage means moving its values. */
export function storageOf(field: ParsedField): "links" | "number" | "boolean" | "text" {
  if (isManyRelation(field)) return "links"
  return field.type === "number" || field.type === "boolean" ? field.type : "text"
}

export function joinTable(entity: ParsedEntity, field: ParsedField): string {
  return `${entity.name}__${field.name}`
}

// Index names use ids, so they stay right when something is renamed.
export function uniqueIndex(entity: ParsedEntity, field: ParsedField): string {
  return `uq_${entity.id}_${field.id}`
}

/** Creates the tables of every collection and singleton that has none yet. */
export async function createTables(db: Db, schema: ParsedSchema): Promise<void> {
  await db.kysely.transaction().execute(async (trx) => {
    for (const entity of schema.entities.values())
      if (!(await tableExists(trx, db.kind, entity.name))) await createEntity(trx, db.kind, entity)
  })
}

export async function tableExists(db: Kysely<any>, kind: Kind, name: string): Promise<boolean> {
  const query =
    kind === "postgres"
      ? sql`select 1 where to_regclass(quote_ident(${name}::text)) is not null`
      : sql`select 1 from sqlite_master where type = 'table' and name = ${name} collate nocase`
  return (await query.execute(db)).rows.length > 0
}

export async function createEntity(trx: Kysely<any>, kind: Kind, entity: ParsedEntity): Promise<void> {
  const text = textType(kind)
  const fields = [...entity.fields.values()]
  let table = trx.schema
    .createTable(entity.name)
    .addColumn("id", text, (column) => column.notNull())
    .addColumn("stage", text, (column) => column.notNull())
    .addColumn("version", "integer", (column) => column.notNull())
    .addColumn("createdAt", text, (column) => column.notNull())
    .addColumn("updatedAt", text, (column) => column.notNull())
    .addColumn("publishedAt", text)
    .addPrimaryKeyConstraint(`pk_${entity.id}`, ["id", "stage"])
  for (const field of fields)
    if (!isManyRelation(field)) table = table.addColumn(field.name, columnType(kind, field))
  await table.execute()

  for (const field of fields) {
    if (isManyRelation(field)) await createLinkTable(trx, kind, entity, field, joinTable(entity, field))
    if (isUnique(field)) await createUniqueIndex(trx, entity, field)
  }
}

export async function dropEntity(trx: Kysely<any>, entity: ParsedEntity): Promise<void> {
  for (const field of entity.fields.values())
    if (isManyRelation(field)) await trx.schema.dropTable(joinTable(entity, field)).execute()
  await trx.schema.dropTable(entity.name).execute()
}

export async function addField(trx: Kysely<any>, kind: Kind, entity: ParsedEntity, field: ParsedField): Promise<void> {
  if (isManyRelation(field)) await createLinkTable(trx, kind, entity, field, joinTable(entity, field))
  else await addColumn(trx, kind, entity, field, field.name)
  if (isUnique(field)) await createUniqueIndex(trx, entity, field)
}

export async function dropField(trx: Kysely<any>, entity: ParsedEntity, field: ParsedField): Promise<void> {
  if (isManyRelation(field)) return trx.schema.dropTable(joinTable(entity, field)).execute()
  if (isUnique(field)) await dropUniqueIndex(trx, entity, field) // SQLite can't drop a column that has an index
  await trx.schema.alterTable(entity.name).dropColumn(field.name).execute()
}

export async function addColumn(
  trx: Kysely<any>,
  kind: Kind,
  entity: ParsedEntity,
  field: ParsedField,
  name: string,
): Promise<void> {
  await trx.schema.alterTable(entity.name).addColumn(name, columnType(kind, field)).execute()
}

export async function createLinkTable(
  trx: Kysely<any>,
  kind: Kind,
  entity: ParsedEntity,
  field: ParsedField,
  name: string,
): Promise<void> {
  const text = textType(kind)
  await trx.schema
    .createTable(name)
    .addColumn("source_id", text, (column) => column.notNull())
    .addColumn("stage", text, (column) => column.notNull())
    .addColumn("target_id", text, (column) => column.notNull())
    .addColumn("position", "integer", (column) => column.notNull())
    .addPrimaryKeyConstraint(`pk_${entity.id}_${field.id}`, ["source_id", "stage", "position"])
    .execute()
  await trx.schema.createIndex(`ix_${entity.id}_${field.id}`).on(name).columns(["target_id", "stage"]).execute()
}

export async function createUniqueIndex(trx: Kysely<any>, entity: ParsedEntity, field: ParsedField): Promise<void> {
  await trx.schema
    .createIndex(uniqueIndex(entity, field))
    .unique()
    .on(entity.name)
    .columns(["stage", field.name])
    .execute()
}

export async function dropUniqueIndex(trx: Kysely<any>, entity: ParsedEntity, field: ParsedField): Promise<void> {
  await trx.schema.dropIndex(uniqueIndex(entity, field)).execute()
}

// "C" compares by character code, which is what SQLite does. It keeps sorting the same on both.
function textType(kind: Kind): RawBuilder<unknown> {
  return kind === "postgres" ? sql`text collate "C"` : sql`text`
}

function columnType(kind: Kind, field: ParsedField): RawBuilder<unknown> {
  const storage = storageOf(field)
  if (storage === "number") return sql`double precision`
  if (storage === "boolean") return kind === "postgres" ? sql`boolean` : sql`integer`
  return textType(kind)
}
