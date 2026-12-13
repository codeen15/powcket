import type { MediaFile, Stage } from "@powcket/schema"
import type { ParsedEntity, ParsedSchema } from "@powcket/schema/validate"
import { FILES } from "../auth/tables.ts"
import type { Db } from "../db/open.ts"
import { ApiError } from "../errors.ts"
import { namesOf } from "./actors.ts"
import { fromRow, type EntryJson } from "./codec.ts"
import { inBatches, loadLinks } from "./links.ts"
import type { Include } from "./query.ts"
import { publishedVersionSql } from "./where.ts"

// Entries shared by several rows are written out for each of them, so nested includes multiply.
// Without a limit, a short query could produce gigabytes and keep the server from answering anyone else.
const MAX_INCLUDED = 20_000

/** `filesBase` goes in front of the addresses of files. */
type Context = { db: Db; schema: ParsedSchema; stage: Stage; filesBase: string }
/** A reference to fill in: `holder[key]`, inside the entry `row`. */
type Slot = { row: object; holder: Record<string, unknown>; key: string }
/** What references are replaced with, by id, and how many entries were added to each of them. */
type Targets = { found: Map<string, object>; added: Map<object, number> }

/**
 * Replaces references in `rows` with the entries and files they point to. Targets are read at the same stage,
 * so published reads never show drafts. A missing target becomes null, or is dropped from a list.
 * Returns how many entries were added to each row, counting nested ones.
 */
export async function applyIncludes(
  context: Context,
  rows: EntryJson[],
  includes: Include[],
): Promise<Map<object, number>> {
  const added = new Map<object, number>()
  for (const { field, target, nested } of includes) {
    if (target) {
      await fill(entriesOf(context, target, nested), rows.map((row) => ({ row, holder: row, key: field.name })), added)
    } else if (field.type === "media") {
      await fill(filesOf(context), rows.map((row) => ({ row, holder: row, key: field.name })), added)
    } else if (field.type === "blocks") {
      const slots = new Map<ParsedEntity, Slot[]>()
      const fileSlots: Slot[] = []
      const blocks = rows.flatMap((row) =>
        (row[field.name] as Record<string, unknown>[]).map((block) => ({ row, block })),
      )
      for (const { row, block } of blocks)
        for (const inner of context.schema.blocks.get(block.type as string)!.fields.values()) {
          if (inner.type === "media") fileSlots.push({ row, holder: block, key: inner.name })
          if (inner.type !== "relation") continue
          const to = context.schema.entities.get(inner.to)!
          if (!slots.has(to)) slots.set(to, [])
          slots.get(to)!.push({ row, holder: block, key: inner.name })
        }
      for (const [to, list] of slots) await fill(entriesOf(context, to, []), list, added)
      await fill(filesOf(context), fileSlots, added)
    }
  }
  return added
}

const entriesOf = (context: Context, target: ParsedEntity, nested: Include[]) => async (ids: string[]): Promise<Targets> => {
  const found = await loadEntries(context, target, ids)
  // Finish the targets before handing them out, because several rows may share one.
  return { found, added: await applyIncludes(context, [...found.values()], nested) }
}

const filesOf = ({ db, filesBase }: Context) => async (ids: string[]): Promise<Targets> => {
  const found = new Map<string, MediaFile>()
  for (const batch of inBatches(ids)) {
    const rows = await db.kysely.selectFrom(FILES).selectAll().where("id", "in", batch).execute()
    for (const { id, name, originalName, type, size, width, height, alt } of rows)
      found.set(id, { id, url: `${filesBase}/files/${id}/${name}`, name: originalName, type, size: Number(size), width, height, alt })
  }
  return { found, added: new Map() }
}

async function fill(load: (ids: string[]) => Promise<Targets>, slots: Slot[], added: Map<object, number>): Promise<void> {
  const refsIn = ({ holder, key }: Slot) => [holder[key] ?? []].flat() as { id: string }[]
  const ids = [...new Set(slots.flatMap(refsIn).map((ref) => ref.id))]
  if (ids.length === 0) return

  const targets = await load(ids)
  let total = [...added.values()].reduce((sum, count) => sum + count, 0)
  for (const slot of slots) {
    const found = refsIn(slot).flatMap((ref) => targets.found.get(ref.id) ?? [])
    const count = found.reduce((sum, entry) => sum + 1 + (targets.added.get(entry) ?? 0), 0)
    added.set(slot.row, (added.get(slot.row) ?? 0) + count)
    total += count
    if (total > MAX_INCLUDED) {
      const message = `would add more than ${MAX_INCLUDED} entries to the answer. Lower the limit or include less`
      throw new ApiError("bad_query", `"include" ${message}`, [{ path: "include", message }])
    }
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
    let query = db.kysely.selectFrom(`${entity.name} as entry`).selectAll("entry").where("entry.stage", "=", stage)
    if (stage === "draft") query = query.select(publishedVersionSql(entity, "entry").as("publishedVersion"))
    const rows = await query.where("entry.id", "in", batch).execute()
    const links = await loadLinks(db.kysely, entity, stage, rows.map((row) => row.id))
    const names = stage === "draft" ? await namesOf(db.kysely, rows.map((row) => row.updatedBy)) : undefined
    for (const row of rows) entries.set(row.id, fromRow(schema, entity, row, links.get(row.id)!, names))
  }
  return entries
}
