import type { Stage } from "@powcket/schema"
import type { ParsedEntity, ParsedSchema } from "@powcket/schema/validate"
import type { Db } from "../db/open.ts"
import { fromRow, type EntryJson } from "./codec.ts"
import { inBatches, loadLinks } from "./links.ts"
import type { Include } from "./query.ts"

type Context = { db: Db; schema: ParsedSchema; stage: Stage }
type Slot = { holder: Record<string, unknown>; key: string }

/**
 * Replaces references in `rows` with the entries they point to. Targets are read at the same stage,
 * so published reads never show drafts. A missing target becomes null, or is dropped from a list.
 */
export async function applyIncludes(context: Context, rows: EntryJson[], includes: Include[]): Promise<void> {
  for (const { field, target, nested } of includes) {
    if (target) {
      await fill(context, target, rows.map((holder) => ({ holder, key: field.name })), nested)
    } else if (field.type === "blocks") {
      const slots = new Map<ParsedEntity, Slot[]>()
      for (const block of rows.flatMap((row) => row[field.name] as Record<string, unknown>[]))
        for (const inner of context.schema.blocks.get(block.type as string)!.fields.values()) {
          if (inner.type !== "relation") continue
          const to = context.schema.entities.get(inner.to)!
          if (!slots.has(to)) slots.set(to, [])
          slots.get(to)!.push({ holder: block, key: inner.name })
        }
      for (const [to, list] of slots) await fill(context, to, list, [])
    }
  }
}

async function fill(context: Context, target: ParsedEntity, slots: Slot[], nested: Include[]): Promise<void> {
  const refsIn = ({ holder, key }: Slot) => [holder[key] ?? []].flat() as { id: string }[]
  const ids = [...new Set(slots.flatMap(refsIn).map((ref) => ref.id))]
  if (ids.length === 0) return

  const entries = await loadEntries(context, target, ids)
  // Finish the targets before handing them out, because several rows may share one.
  await applyIncludes(context, [...entries.values()], nested)
  for (const slot of slots) {
    const found = refsIn(slot).flatMap((ref) => entries.get(ref.id) ?? [])
    slot.holder[slot.key] = Array.isArray(slot.holder[slot.key]) ? found : (found[0] ?? null)
  }
}

async function loadEntries(
  { db, schema, stage }: Context,
  entity: ParsedEntity,
  ids: string[],
): Promise<Map<string, EntryJson>> {
  const entries = new Map<string, EntryJson>()
  for (const batch of inBatches(ids)) {
    const query = db.kysely.selectFrom(entity.name).selectAll().where("stage", "=", stage).where("id", "in", batch)
    const rows = await query.execute()
    const links = await loadLinks(db.kysely, entity, stage, rows.map((row) => row.id))
    for (const row of rows) entries.set(row.id, fromRow(schema, entity, row, links.get(row.id)!))
  }
  return entries
}
