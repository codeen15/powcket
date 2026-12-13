import type { ParsedEntity, ParsedSchema, StoredBlock } from "@powcket/schema/validate"
import { sql } from "kysely"
import type { Db } from "../db/open.ts"

export type Usage = {
  entity: string
  kind: "collection" | "singleton"
  id: string
  /** The entry's first text that has a value, or null. */
  title: string | null
  /** Whether the published version uses the file. The draft may have stopped using it. */
  published: boolean
}

/** Lists the entries that use a file, each once, also if only the draft or only the published version does. */
export async function findUsage(db: Db, schema: ParsedSchema, id: string): Promise<Usage[]> {
  const usage: Usage[] = []
  for (const entity of schema.entities.values()) {
    const fields = [...entity.fields.values()]
    const media = fields.filter((field) => field.type === "media")
    const blocks = fields.filter((field) => field.type === "blocks")
    if (media.length + blocks.length === 0) continue

    const inBlocks = `%"${id.replace(/[\\%_]/g, "\\$&")}"%`
    const found = await db.kysely
      .selectFrom(entity.name)
      .selectAll()
      .where((eb) =>
        eb.or([
          ...media.map((field) => eb(field.name, "=", id)),
          // Finds too much, such as a text that is the id, so each one is looked at below.
          ...blocks.map((field) => sql<boolean>`${sql.ref(field.name)} like ${inBlocks} escape '\\'`),
        ]),
      )
      .orderBy("stage") // drafts first, for their title
      .orderBy("id")
      .execute()

    const entries = new Map<string, Usage>()
    for (const row of found) {
      const isUsed = media.some((field) => row[field.name] === id) || blocks.some((field) => usesFile(schema, row[field.name], id))
      if (!isUsed) continue
      const entry = entries.get(row.id) ?? { entity: entity.name, kind: entity.kind, id: row.id, title: titleOf(entity, row), published: false }
      if (row.stage === "published") entry.published = true
      entries.set(row.id, entry)
    }
    usage.push(...entries.values())
  }
  return usage
}

function usesFile(schema: ParsedSchema, stored: string | null, id: string): boolean {
  if (stored === null) return false
  return (JSON.parse(stored) as StoredBlock[]).some((item) =>
    [...(schema.blocksById.get(item.b)?.fields.values() ?? [])].some((field) => field.type === "media" && item.f[field.id] === id),
  )
}

function titleOf(entity: ParsedEntity, row: Record<string, unknown>): string | null {
  for (const field of entity.fields.values()) if (field.type === "text" && row[field.name]) return row[field.name] as string
  return null
}
