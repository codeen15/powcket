import type { Stage } from "@powcket/schema"
import type { Issue, ParsedEntity, ParsedField, ParsedSchema, StoredBlock } from "@powcket/schema/validate"
import type { Kysely } from "kysely"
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
  for (const [name, targets] of values) {
    const table = joinTable(entity, entity.fields.get(name)!)
    await db.deleteFrom(table).where("source_id", "=", id).where("stage", "=", stage).execute()
    const rows = targets.map((target, position) => ({ source_id: id, stage, target_id: target, position }))
    for (const batch of inBatches(rows)) await db.insertInto(table).values(batch).execute()
  }
}

/** Reports every reference, including those inside blocks, whose target doesn't exist. */
export async function findMissingTargets(
  db: Kysely<any>,
  schema: ParsedSchema,
  entity: ParsedEntity,
  data: Record<string, unknown>,
): Promise<Issue[]> {
  const refs: { to: string; id: string; path: string }[] = []
  const collect = (field: ParsedField, value: unknown, path: string) => {
    if (field.type !== "relation" || value === null || value === undefined) return
    if (field.many) (value as string[]).forEach((id, n) => refs.push({ to: field.to, id, path: `${path}.${n}` }))
    else refs.push({ to: field.to, id: value as string, path })
  }
  for (const [name, value] of Object.entries(data)) {
    const field = entity.fields.get(name)!
    if (field.type !== "blocks") collect(field, value, name)
    else
      for (const [n, item] of (value as StoredBlock[]).entries())
        for (const inner of schema.blocksById.get(item.b)!.fields.values())
          collect(inner, item.f[inner.id], `${name}.${n}.${inner.name}`)
  }

  const found = new Set<string>()
  for (const to of new Set(refs.map((ref) => ref.to))) {
    const ids = [...new Set(refs.filter((ref) => ref.to === to).map((ref) => ref.id))]
    for (const batch of inBatches(ids)) {
      const rows = await db.selectFrom(to).select("id").where("stage", "=", "draft").where("id", "in", batch).execute()
      for (const row of rows) found.add(`${to}/${row.id}`)
    }
  }
  return refs
    .filter((ref) => !found.has(`${ref.to}/${ref.id}`))
    .map((ref) => ({ path: ref.path, message: `there is no entry "${ref.id}" in "${ref.to}"` }))
}
