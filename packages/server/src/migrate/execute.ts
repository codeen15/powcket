import type { ParsedField, ParsedSchema } from "@powcket/schema/validate"
import type { Kysely } from "kysely"
import { toColumn } from "../content/codec.ts"
import { replaceLinks } from "../content/links.ts"
import type { Db } from "../db/open.ts"
import {
  addColumn,
  addField,
  createEntity,
  createLinkTable,
  createUniqueIndex,
  dropEntity,
  dropField,
  dropUniqueIndex,
  isManyRelation,
  isUnique,
  joinTable,
  storageOf,
} from "../db/tables.ts"
import { convertEntries, pairEntities, withChangedFields, type EntityPair } from "./content.ts"

/** A name change that goes through a temporary name. `from` is already temporary for values that moved. */
type Rename = { from: string; temporary: string; to: string }

/**
 * Changes tables and content from one schema to another. Deletes whatever the new schema has no place for,
 * so check `planMigration` first. Must run in a transaction: a failure partway leaves things half done.
 */
export async function executeMigration(
  trx: Kysely<any>,
  kind: Db["kind"],
  from: ParsedSchema,
  to: ParsedSchema,
): Promise<void> {
  const pairs = pairEntities(from, to)
  for (const pair of pairs) await moveValues(trx, kind, from, to, pair)

  const kept = new Set(pairs.map((pair) => pair.from.id))
  for (const entity of from.entities.values()) if (!kept.has(entity.id)) await dropEntity(trx, entity)

  for (const pair of pairs)
    await renameAll(columnRenames(pair), (name, next) =>
      trx.schema.alterTable(pair.from.name).renameColumn(name, next).execute(),
    )
  await renameAll(pairs.flatMap(tableRenames), (name, next) => trx.schema.alterTable(name).renameTo(next).execute())

  const existing = new Set([...from.entities.values()].map((entity) => entity.id))
  for (const entity of to.entities.values()) if (!existing.has(entity.id)) await createEntity(trx, kind, entity)
  for (const pair of pairs)
    for (const { from: before, to: after } of pair.fields) {
      if (!after) continue
      if (!before) await addField(trx, kind, pair.to, after)
      else if (isUnique(after) && (!isUnique(before) || hasMoved(before, after)))
        await createUniqueIndex(trx, pair.to, after)
    }
}

/**
 * Converts the content of one table, and drops the columns, link tables and indexes that are no longer
 * needed. Fields that are now stored differently end up under their temporary name.
 */
async function moveValues(trx: Kysely<any>, kind: Db["kind"], from: ParsedSchema, to: ParsedSchema, pair: EntityPair) {
  const table = pair.from.name
  for (const { from: before, to: after } of pair.fields) {
    if (!before || !after || !hasMoved(before, after)) continue
    if (isManyRelation(after)) await createLinkTable(trx, kind, pair.from, after, temporaryLinks(pair, after))
    else await addColumn(trx, kind, pair.from, after, temporary(after.id))
  }

  for (const changed of withChangedFields([pair], from, to)) {
    const fields = changed.fields.filter((field) => field.from && field.to)
    if (fields.length === 0) continue
    for await (const { id, stage, values } of convertEntries(trx, from, to, { ...pair, fields })) {
      const columns: Record<string, unknown> = {}
      for (const { pair: field, before, after } of values) {
        const [old, next] = [field.from!, field.to!]
        const moved = hasMoved(old, next)
        if (!moved && JSON.stringify(before) === JSON.stringify(after)) continue
        if (!isManyRelation(next)) columns[moved ? temporary(next.id) : old.name] = toColumn(next, after, kind)
        else await replaceLinks(trx, moved ? temporaryLinks(pair, next) : joinTable(pair.from, old), stage, id, after as string[])
      }
      if (Object.keys(columns).length > 0)
        await trx.updateTable(table).set(columns).where("id", "=", id).where("stage", "=", stage).execute()
    }
  }

  for (const { from: before, to: after } of pair.fields) {
    if (!before) continue
    if (!after || hasMoved(before, after)) await dropField(trx, pair.from, before)
    else if (isUnique(before) && !isUnique(after)) await dropUniqueIndex(trx, pair.from, before)
  }
}

function hasMoved(from: ParsedField, to: ParsedField): boolean {
  return storageOf(from) !== storageOf(to)
}

function columnRenames(pair: EntityPair): Rename[] {
  return pair.fields.flatMap(({ from, to }) => {
    if (!from || !to || isManyRelation(to)) return []
    const name = temporary(to.id)
    return [{ from: hasMoved(from, to) ? name : from.name, temporary: name, to: to.name }]
  })
}

function tableRenames(pair: EntityPair): Rename[] {
  const links = pair.fields.flatMap(({ from, to }) => {
    if (!from || !to || !isManyRelation(to)) return []
    const name = temporaryLinks(pair, to)
    return [{ from: hasMoved(from, to) ? name : joinTable(pair.from, from), temporary: name, to: joinTable(pair.to, to) }]
  })
  return [{ from: pair.from.name, temporary: temporary(pair.from.id), to: pair.to.name }, ...links]
}

/** Moves everything out of the way first, so swapped names and names that differ only in case work. */
async function renameAll(renames: Rename[], rename: (from: string, to: string) => Promise<unknown>): Promise<void> {
  const changed = renames.filter(({ from, to }) => from !== to)
  for (const { from, temporary } of changed) if (from !== temporary) await rename(from, temporary)
  for (const { temporary, to } of changed) await rename(temporary, to)
}

// Names from a schema start with a letter, so these can't clash with one.
function temporary(id: string): string {
  return `_tmp_${id}`
}

function temporaryLinks(pair: EntityPair, field: ParsedField): string {
  return `${temporary(pair.from.id)}__${field.id}`
}
