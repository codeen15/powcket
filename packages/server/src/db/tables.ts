import type { ParsedEntity, ParsedField, ParsedSchema } from "@powcket/schema/validate"
import { sql } from "kysely"
import type { Db } from "./open.ts"

/** True for fields stored in their own table, one row per linked entry, instead of a column. */
export function isManyRelation(field: ParsedField): boolean {
  return field.type === "relation" && field.many === true
}

export function joinTable(entity: ParsedEntity, field: ParsedField): string {
  return `${entity.name}__${field.name}`
}

export function uniqueIndex(entity: ParsedEntity, field: ParsedField): string {
  return `uq_${entity.id}_${field.id}`
}

/** Creates any missing tables and indexes. Changing existing tables is the job of migrations. */
export async function createTables(db: Db, schema: ParsedSchema): Promise<void> {
  // "C" compares by character code, which is what SQLite does. It keeps sorting the same on both.
  const text = db.kind === "postgres" ? sql`text collate "C"` : sql`text`
  const boolean = db.kind === "postgres" ? sql`boolean` : sql`integer`

  await db.kysely.transaction().execute(async (trx) => {
    for (const entity of schema.entities.values()) {
      let table = trx.schema
        .createTable(entity.name)
        .ifNotExists()
        .addColumn("id", text, (column) => column.notNull())
        .addColumn("stage", text, (column) => column.notNull())
        .addColumn("version", "integer", (column) => column.notNull())
        .addColumn("createdAt", text, (column) => column.notNull())
        .addColumn("updatedAt", text, (column) => column.notNull())
        .addColumn("publishedAt", text)
        .addPrimaryKeyConstraint(`pk_${entity.id}`, ["id", "stage"])
      for (const field of entity.fields.values()) {
        if (isManyRelation(field)) continue
        const type = field.type === "number" ? sql`double precision` : field.type === "boolean" ? boolean : text
        table = table.addColumn(field.name, type)
      }
      await table.execute()

      for (const field of entity.fields.values()) {
        if (isManyRelation(field)) {
          await trx.schema
            .createTable(joinTable(entity, field))
            .ifNotExists()
            .addColumn("source_id", text, (column) => column.notNull())
            .addColumn("stage", text, (column) => column.notNull())
            .addColumn("target_id", text, (column) => column.notNull())
            .addColumn("position", "integer", (column) => column.notNull())
            .addPrimaryKeyConstraint(`pk_${entity.id}_${field.id}`, ["source_id", "stage", "position"])
            .execute()
          await trx.schema
            .createIndex(`ix_${entity.id}_${field.id}`)
            .ifNotExists()
            .on(joinTable(entity, field))
            .columns(["target_id", "stage"])
            .execute()
        }
        if (field.type === "slug" || ("unique" in field && field.unique)) {
          await trx.schema
            .createIndex(uniqueIndex(entity, field))
            .ifNotExists()
            .unique()
            .on(entity.name)
            .columns(["stage", field.name])
            .execute()
        }
      }
    }
  })
}
