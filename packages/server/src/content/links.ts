import type { Stage } from "@powcket/schema"
import type { Issue, ParsedEntity, ParsedField, ParsedSchema, StoredBlock } from "@powcket/schema/validate"
import type { Kysely } from "kysely"
import { FILES } from "../auth/tables.ts"
import { isManyRelation, joinTable } from "../db/tables.ts"

const BATCH = 500

/** Splits a list so a single statement never gets too many parameters. */
export function inBatches<T>(items: readonly T[]): T[][] {
  return Array.from({ length: Math.ceil(items.length / BATCH) }, (_, n) => items.slice(n * BATCH, (n + 1) * BATCH))
}

/** Loads many-relation ids, in order, as entry id -> field name -> linked ids. */
export async function loadLinks(
  db: Kysely<any>,
  entity: ParsedEntity,
  stage: Stage,
  ids: readonly string[],
): Promise<Map<string, Map<string, string[]>>> {
  const links = new Map(ids.map((id) => [id, new Map<string, string[]>()]))
  for (const field of [...entity.fields.values()].filter(isManyRelation)) {
    for (const batch of inBatches(ids)) {
      const rows = await db
        .selectFrom(joinTable(entity, field))
        .select(["source_id", "target_id"])
        .where("stage", "=", stage)
        .where("source_id", "in", batch)
        .orderBy("source_id")
        .orderBy("position")
        .execute()
      for (const row of rows) {
        const fields = links.get(row.source_id)!
        const targets = fields.get(field.name)
        if (targets) targets.push(row.target_id)
        else fields.set(field.name, [row.target_id])
      }
    }
  }
  return links
}

/** Replaces the links of the given many-relation fields at one stage. */
export async function saveLinks(
  db: Kysely<any>,
  entity: ParsedEntity,
  stage: Stage,
  id: string,
  values: Map<string, string[]>,
): Promise<void> {
  for (const [name, targets] of values)
    await replaceLinks(db, joinTable(entity, entity.fields.get(name)!), stage, id, targets)
}

export async function replaceLinks(
  db: Kysely<any>,
  table: string,
  stage: Stage,
  id: string,
  targets: readonly string[],
): Promise<void> {
  await db.deleteFrom(table).where("source_id", "=", id).where("stage", "=", stage).execute()
  const rows = targets.map((target, position) => ({ source_id: id, stage, target_id: target, position }))
  for (const batch of inBatches(rows)) await db.insertInto(table).values(batch).execute()
}

/** `to` is the table with the target, which is `FILES` for media. */
type Reference = { to: string; id: string; path: string }

/** Lists every reference in an entry's values, to entries and to files, including those inside blocks. */
function referencesIn(schema: ParsedSchema, entity: ParsedEntity, data: Record<string, unknown>): Reference[] {
  const refs: Reference[] = []
  const collect = (field: ParsedField, value: unknown, path: string) => {
    if (value === null || value === undefined) return
    if (field.type === "media") refs.push({ to: FILES, id: value as string, path })
    if (field.type !== "relation") return
    if (field.many) (value as string[]).forEach((id, n) => refs.push({ to: field.to, id, path: `${path}.${n}` }))
    else refs.push({ to: field.to, id: value as string, path })
  }
  for (const [name, value] of Object.entries(data)) {
    const field = entity.fields.get(name)!
    if (field.type !== "blocks") collect(field, value, name)
    else
      for (const [n, item] of (value as StoredBlock[]).entries())
        for (const inner of schema.blocksById.get(item.b)?.fields.values() ?? [])
          collect(inner, item.f[inner.id], `${name}.${n}.${inner.name}`)
  }
  return refs
}

/** Identifies the targets an entry already points to, for `findMissingTargets`. */
export function knownTargets(schema: ParsedSchema, entity: ParsedEntity, data: Record<string, unknown>): Set<string> {
  return new Set(referencesIn(schema, entity, data).map((ref) => `${ref.to}/${ref.id}`))
}

/**
 * Reports references whose target doesn't exist. `known` targets are accepted even if they were deleted
 * since, so that an old reference doesn't block changes to the rest of the entry.
 */
export async function findMissingTargets(
  db: Kysely<any>,
  schema: ParsedSchema,
  entity: ParsedEntity,
  data: Record<string, unknown>,
  known: ReadonlySet<string>,
): Promise<Issue[]> {
  const refs = referencesIn(schema, entity, data).filter((ref) => !known.has(`${ref.to}/${ref.id}`))
  const found = new Set<string>()
  for (const to of new Set(refs.map((ref) => ref.to))) {
    const ids = [...new Set(refs.filter((ref) => ref.to === to).map((ref) => ref.id))]
    for (const batch of inBatches(ids)) {
      const targets = db.selectFrom(to).select("id").where("id", "in", batch)
      const rows = await (to === FILES ? targets : targets.where("stage", "=", "draft")).execute()
      for (const row of rows) found.add(`${to}/${row.id}`)
    }
  }
  return refs
    .filter((ref) => !found.has(`${ref.to}/${ref.id}`))
    .map((ref) => ({ path: ref.path, message: ref.to === FILES ? `there is no file "${ref.id}"` : `there is no entry "${ref.id}" in "${ref.to}"` }))
}
