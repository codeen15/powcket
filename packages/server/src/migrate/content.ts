import type { Stage } from "@powcket/schema"
import {
  convertValue,
  diffSchemas,
  DISPLAY_CHANGES,
  hasContent,
  type ParsedEntity,
  type ParsedField,
  type ParsedSchema,
  type StoredBlock,
} from "@powcket/schema/validate"
import type { Kysely } from "kysely"
import { toData } from "../content/codec.ts"
import { loadLinks } from "../content/links.ts"

const PAGE = 500

/** A field before and after. `from` is missing if it was added, and `to` if it was deleted. */
export type FieldPair = { from?: ParsedField | undefined; to?: ParsedField | undefined }
/** A collection or singleton that exists on both sides, matched by id. */
export type EntityPair = { from: ParsedEntity; to: ParsedEntity; fields: FieldPair[] }
export type Conversion = { id: string; stage: Stage; values: { pair: FieldPair; before: unknown; after: unknown }[] }

/** Where a collection, singleton, block or field sits in the schema file. */
export function pathOf(owner: { name: string; kind?: ParsedEntity["kind"] }, field?: ParsedField): string {
  const path = `${owner.kind ? `${owner.kind}s` : "blocks"}.${owner.name}`
  return field ? `${path}.fields.${field.name}` : path
}

export function pairEntities(from: ParsedSchema, to: ParsedSchema): EntityPair[] {
  const after = new Map([...to.entities.values()].map((entity) => [entity.id, entity]))
  return [...from.entities.values()].flatMap((entity) => {
    const match = after.get(entity.id)
    return match ? [{ from: entity, to: match, fields: pairFields(entity.fields, match.fields) }] : []
  })
}

function pairFields(from: Map<string, ParsedField>, to: Map<string, ParsedField>): FieldPair[] {
  const added = new Map([...to.values()].map((field) => [field.id, field]))
  const pairs: FieldPair[] = [...from.values()].map((field) => {
    const match = added.get(field.id)
    added.delete(field.id)
    return { from: field, to: match }
  })
  return [...pairs, ...[...added.values()].map((field) => ({ to: field }))]
}

/** Keeps only the fields whose values could change, including blocks fields whose block types changed. */
export function withChangedFields(pairs: EntityPair[], from: ParsedSchema, to: ParsedSchema): EntityPair[] {
  const changed = new Set<string>()
  for (const change of diffSchemas(from, to)) {
    if (change.kind === "changeMenu") continue
    const { owner, kind } = change
    if (kind === "renameOwner" || kind === "renameField" || kind === "addOwner" || DISPLAY_CHANGES.has(kind)) continue
    if (owner.kind === "block") changed.add(owner.id)
    else if (kind === "changeField") changed.add(`${owner.id}/${change.to.id}`)
    else if (kind === "addField" || kind === "dropField") changed.add(`${owner.id}/${change.field.id}`)
  }
  return pairs.flatMap((pair) => {
    const fields = pair.fields.filter(
      ({ from: before, to: after }) =>
        changed.has(`${pair.from.id}/${(before ?? after)!.id}`) ||
        (before?.type === "blocks" && before.allow.some((name) => changed.has(from.blocks.get(name)!.id))),
    )
    return fields.length > 0 ? [{ ...pair, fields }] : []
  })
}

/**
 * Reads every entry of a collection or singleton and converts the values of `pair.fields`. Both the plan
 * and the migration use this, so the losses that are reported are the ones that happen. `onLoss` gets the
 * old path of whatever loses something.
 */
export async function* convertEntries(
  trx: Kysely<any>,
  from: ParsedSchema,
  to: ParsedSchema,
  pair: EntityPair,
  onLoss: (path: string, entryId: string) => void = () => {},
): AsyncGenerator<Conversion> {
  for (const stage of ["draft", "published"] as const) {
    for (let last: string | undefined; ; ) {
      let page = trx.selectFrom(pair.from.name).selectAll().where("stage", "=", stage).orderBy("id").limit(PAGE)
      if (last !== undefined) page = page.where("id", ">", last)
      const rows = await page.execute()
      const links = await loadLinks(trx, pair.from, stage, rows.map((row) => row.id))
      for (const row of rows) {
        const data = toData(pair.from, row, links.get(row.id)!)
        const lose = (path: string) => onLoss(path, row.id)
        const values = pair.fields.map((fields) => {
          const before = fields.from && data[fields.from.name]
          return { pair: fields, before, after: convertField(from, to, pair.from, fields, before, lose) }
        })
        yield { id: row.id, stage, values }
      }
      if (rows.length < PAGE) break
      last = rows.at(-1)!.id
    }
  }
}

function convertField(
  from: ParsedSchema,
  to: ParsedSchema,
  entity: ParsedEntity,
  pair: FieldPair,
  value: unknown,
  lose: (path: string) => void,
): unknown {
  if (!pair.from) return undefined
  const path = pathOf(entity, pair.from)
  if (!pair.to) {
    if (hasContent(value)) lose(path)
    return undefined
  }
  if (pair.from.type === "blocks" && pair.to.type === "blocks")
    return convertBlocks(from, to, pair.to.allow, value as StoredBlock[], path, lose)
  const converted = convertValue(pair.from, pair.to, value)
  if (converted.lost) lose(path)
  return converted.value
}

function convertBlocks(
  from: ParsedSchema,
  to: ParsedSchema,
  allow: readonly string[],
  items: StoredBlock[],
  path: string,
  lose: (path: string) => void,
): StoredBlock[] {
  return items.flatMap((item) => {
    const before = from.blocksById.get(item.b)!
    const after = to.blocksById.get(item.b)
    if (!after || !allow.includes(after.name)) {
      lose(after ? path : pathOf(before))
      return []
    }
    const f: Record<string, unknown> = {}
    for (const pair of pairFields(before.fields, after.fields)) {
      if (!pair.from || item.f[pair.from.id] === undefined) continue
      const value = item.f[pair.from.id]
      const converted = pair.to ? convertValue(pair.from, pair.to, value) : { value: undefined, lost: hasContent(value) }
      if (converted.lost) lose(pathOf(before, pair.from))
      if (pair.to) f[pair.to.id] = converted.value
    }
    return [{ ...item, f }]
  })
}
