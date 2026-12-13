import type { UpdatedBy } from "@powcket/schema"
import type { ParsedBlock, ParsedEntity, ParsedField, ParsedSchema, StoredBlock } from "@powcket/schema/validate"
import type { Db } from "../db/open.ts"
import { isManyRelation } from "../db/tables.ts"

export type EntryJson = Record<string, unknown> & { id: string }

const JSON_TYPES = new Set(["richtext", "json", "blocks"])

/** Turns validated values into column values. Many-relations are left out: they have their own tables. */
export function toColumns(
  entity: ParsedEntity,
  data: Record<string, unknown>,
  kind: Db["kind"],
): Record<string, unknown> {
  const columns: Record<string, unknown> = {}
  for (const [name, value] of Object.entries(data)) {
    const field = entity.fields.get(name)!
    if (!isManyRelation(field)) columns[name] = toColumn(field, value, kind)
  }
  return columns
}

export function toColumn(field: ParsedField, value: unknown, kind: Db["kind"]): unknown {
  if (value !== null && JSON_TYPES.has(field.type)) return JSON.stringify(value)
  return typeof value === "boolean" && kind === "sqlite" ? Number(value) : value
}

/** The reverse of `toColumns`, giving values in the form `validateEntry` returns. */
export function toData(
  entity: ParsedEntity,
  row: Record<string, unknown>,
  many: Map<string, string[]>,
): Record<string, unknown> {
  const data: Record<string, unknown> = {}
  for (const field of entity.fields.values()) {
    const value = row[field.name] ?? null
    if (isManyRelation(field)) data[field.name] = many.get(field.name) ?? []
    else if (value === null) data[field.name] = field.type === "blocks" ? [] : null
    else if (JSON_TYPES.has(field.type)) data[field.name] = JSON.parse(value as string)
    else data[field.name] = field.type === "boolean" ? Boolean(value) : value
  }
  return data
}

/**
 * Turns a row, plus the ids from its many-relations, into the entry the API returns. Drafts also say who saved
 * them last, using `names` for the users and tokens, and which version is published (`row.publishedVersion`, null if
 * none), so published entries never do.
 */
export function fromRow(
  schema: ParsedSchema,
  entity: ParsedEntity,
  row: Record<string, unknown>,
  many: Map<string, string[]>,
  names: Map<string, UpdatedBy> = new Map(),
): EntryJson {
  const data = toData(entity, row, many)
  const entry: EntryJson = {
    id: row.id as string,
    version: Number(row.version),
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    publishedAt: row.publishedAt ?? null,
  }
  if (row.stage === "draft") {
    entry.updatedBy = names.get(row.updatedBy as string) ?? null
    entry.publishedVersion = row.publishedVersion == null ? null : Number(row.publishedVersion)
  }
  for (const field of entity.fields.values()) {
    const value = data[field.name]
    entry[field.name] = field.type === "blocks" ? blocksJson(schema, value as StoredBlock[]) : fieldJson(field, value)
  }
  return entry
}

function blocksJson(schema: ParsedSchema, items: StoredBlock[]): Record<string, unknown>[] {
  return items.flatMap((item) => {
    const block = schema.blocksById.get(item.b)
    return block ? [blockJson(block, item)] : [] // the block type was removed from the schema
  })
}

function blockJson(block: ParsedBlock, item: StoredBlock): Record<string, unknown> {
  const json: Record<string, unknown> = { id: item.i, type: block.name }
  for (const field of block.fields.values()) json[field.name] = fieldJson(field, item.f[field.id])
  return json
}

function fieldJson(field: ParsedField, value: unknown): unknown {
  if (isManyRelation(field)) return ((value ?? []) as string[]).map((id) => ({ id }))
  if (value === null || value === undefined) return null
  return field.type === "relation" || field.type === "media" ? { id: value } : value
}
