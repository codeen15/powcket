import {
  diffSchemas,
  isBlank,
  MAX_UNIQUE_TEXT,
  type Change,
  type ParsedField,
  type ParsedSchema,
  type StoredBlock,
} from "@powcket/schema/validate"
import type { Kysely } from "kysely"
import { isUnique } from "../db/tables.ts"
import { convertEntries, pairEntities, pathOf, withChangedFields, type Conversion, type EntityPair } from "./content.ts"

/** Something that affects stored content. `entries` counts an entry once, even if its draft and published version differ. */
export type Loss = { path: string; message: string; entries: number }
export type MigrationPlan = {
  changes: Change[]
  /** Content that would be deleted. Needs confirmation. */
  losses: Loss[]
  /** Content that has to be fixed first. Can't be confirmed. */
  blocked: Loss[]
  warnings: string[]
}

/** Works out what changing the schema would do to the stored content. Only reads. */
export async function planMigration(trx: Kysely<any>, from: ParsedSchema, to: ParsedSchema): Promise<MigrationPlan> {
  const losses = new Entries()
  const missing = new Entries()
  const blocked: Loss[] = []
  const wasRequired = requiredFields(from)

  for (const pair of withChangedFields(pairEntities(from, to), from, to)) {
    const unique = new UniqueCheck(pair)
    const key = (id: string) => `${pair.from.id}/${id}`
    for await (const entry of convertEntries(trx, from, to, pair, (path, id) => losses.add(path, key(id)))) {
      unique.add(entry)
      if (entry.stage === "published")
        for (const path of missingIn(to, pair, entry, wasRequired)) missing.add(path, key(entry.id))
    }
    blocked.push(...unique.problems())
  }

  const kept = new Set([...to.entities.values()].map((entity) => entity.id))
  for (const entity of from.entities.values()) {
    if (kept.has(entity.id)) continue
    const rows = await trx.selectFrom(entity.name).select("id").where("stage", "=", "draft").execute()
    for (const row of rows) losses.add(pathOf(entity), `${entity.id}/${row.id}`)
  }

  const changes = diffSchemas(from, to)
  const deleted = new Set(changes.flatMap((change) => droppedId(change) ?? []))
  return {
    changes,
    losses: places(from).flatMap(({ path, id }) => {
      const entries = losses.count(path)
      const message = deleted.has(id) ? "will be deleted" : "values that don't fit the new settings will be deleted"
      return entries > 0 ? [{ path, message, entries }] : []
    }),
    blocked,
    warnings: places(to).flatMap(({ path, owner, field }) => {
      const entries = missing.count(path)
      if (entries === 0) return []
      const start = entries === 1 ? "1 published entry has" : `${entries} published entries have`
      const where = "kind" in owner ? `in "${owner.name}"` : `in a "${owner.name}" block`
      return [`${start} no value for the required field "${field!.name}" ${where}, and will return null until you add one`]
    }),
  }
}

/** Sets of entries by schema path. */
class Entries {
  readonly #byPath = new Map<string, Set<string>>()

  add(path: string, entry: string): void {
    const entries = this.#byPath.get(path)
    if (entries) entries.add(entry)
    else this.#byPath.set(path, new Set([entry]))
  }

  count(path: string): number {
    return this.#byPath.get(path)?.size ?? 0
  }
}

/** Finds values that would break the unique rule of fields that weren't unique before. */
class UniqueCheck {
  readonly #fields: { field: ParsedField; path: string; seen: Map<string, Set<string>>; tooLong: Set<string> }[]

  constructor(pair: EntityPair) {
    this.#fields = pair.fields.flatMap(({ from, to }) =>
      from && to && isUnique(to) && !isUnique(from)
        ? [{ field: to, path: pathOf(pair.to, to), seen: new Map(), tooLong: new Set<string>() }]
        : [],
    )
  }

  add({ id, stage, values }: Conversion): void {
    for (const { field, seen, tooLong } of this.#fields) {
      const value = values.find(({ pair }) => pair.to === field)!.after
      if (value === null) continue
      if (typeof value === "string" && value.length > MAX_UNIQUE_TEXT) tooLong.add(id)
      const key = `${stage}/${value}`
      const entries = seen.get(key)
      if (entries) entries.add(id)
      else seen.set(key, new Set([id]))
    }
  }

  problems(): Loss[] {
    return this.#fields.flatMap(({ path, seen, tooLong }) => {
      const repeated = new Set([...seen.values()].filter((entries) => entries.size > 1).flatMap((entries) => [...entries]))
      const long = `has values longer than ${MAX_UNIQUE_TEXT} characters, so it can't be unique`
      return [
        { path, message: "has repeated values, so it can't be unique", entries: repeated.size },
        { path, message: long, entries: tooLong.size },
      ].filter((problem) => problem.entries > 0)
    })
  }
}

/** Paths of fields that became required and have no value in this entry. */
function missingIn(to: ParsedSchema, pair: EntityPair, entry: Conversion, wasRequired: Set<string>): string[] {
  return entry.values.flatMap(({ pair: { to: field }, after }) => {
    if (!field) return []
    const paths: string[] = []
    const isNew = field.required && !wasRequired.has(`${pair.to.id}/${field.id}`)
    if (isNew && isBlank(after)) paths.push(pathOf(pair.to, field))
    if (field.type !== "blocks") return paths
    for (const item of (after ?? []) as StoredBlock[]) {
      const block = to.blocksById.get(item.b)!
      for (const inner of block.fields.values())
        if (inner.required && !wasRequired.has(`${block.id}/${inner.id}`) && isBlank(item.f[inner.id]))
          paths.push(pathOf(block, inner))
    }
    return paths
  })
}

function requiredFields(schema: ParsedSchema): Set<string> {
  return new Set(places(schema).flatMap(({ id, field }) => (field?.required ? [id] : [])))
}

/** Every owner and field in the order of the file, so messages come in a steady order. */
function places(schema: ParsedSchema) {
  return [...schema.entities.values(), ...schema.blocks.values()].flatMap((owner) => [
    { path: pathOf(owner), id: owner.id, owner, field: undefined },
    ...[...owner.fields.values()].map((field) => ({
      path: pathOf(owner, field),
      id: `${owner.id}/${field.id}`,
      owner,
      field,
    })),
  ])
}

function droppedId(change: Change): string | undefined {
  if (change.kind === "dropField") return `${change.owner.id}/${change.field.id}`
  return change.kind === "dropOwner" ? change.owner.id : undefined
}
