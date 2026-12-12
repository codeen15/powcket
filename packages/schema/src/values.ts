import type { Issue, ParsedBlock, ParsedEntity, ParsedField, ParsedSchema } from "./parse.ts"

/** A block item as stored: item id, block id, and values by field id, so renames never touch content. */
export type StoredBlock = { i: string; b: string; f: Record<string, unknown> }

const MAX_SLUG = 80
// Postgres can't index much longer values, so unique text is limited on both databases.
export const MAX_UNIQUE_TEXT = 500
const DATE = /^(\d{4})-(\d{2})-(\d{2})(T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2}))?$/

/** Turns text into a URL-friendly slug, keeping letters from every script. Returns "" if nothing is left. */
export function slugify(text: string): string {
  const words = text
    .normalize("NFKD") // also spells out characters such as the trademark sign, so lowercase comes after
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .normalize("NFC")
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, "-")
    .replace(/^-/, "")
  let end = Math.min(words.length, MAX_SLUG)
  if (end < words.length && /[\ud800-\udbff]/.test(words[end - 1]!)) end--
  return words.slice(0, end).replace(/-$/, "")
}

/** Returns the date in UTC ISO form, or undefined if it isn't an unambiguous date. */
export function normalizeDate(value: unknown): string | undefined {
  let date: Date
  if (value instanceof Date) date = value
  else {
    const parts = typeof value === "string" ? DATE.exec(value) : null
    if (!parts) return undefined
    const [year, month, day] = [Number(parts[1]), Number(parts[2]), Number(parts[3])]
    if (month < 1 || month > 12 || day < 1 || day > new Date(Date.UTC(2000 + (year % 400), month, 0)).getUTCDate())
      return undefined
    date = new Date(value as string)
  }
  if (Number.isNaN(date.getTime())) return undefined
  const iso = date.toISOString()
  return iso.length === 24 ? iso : undefined // outside years 0000-9999 the text no longer sorts by time
}

/** True for text both databases can store. Postgres can't store the NUL character. */
export function isStorableText(value: unknown): value is string {
  return typeof value === "string" && !value.includes("\u0000")
}

/** Checks and normalises the fields that were given. Required fields are checked by `missingRequired`. */
export function validateEntry(
  schema: ParsedSchema,
  entity: ParsedEntity,
  input: unknown,
): { data: Record<string, unknown>; issues: Issue[] } {
  const issues: Issue[] = []
  if (!isObject(input)) return { data: {}, issues: [{ path: "data", message: "must be an object" }] }
  return { data: readFields(schema, entity, input, "", (field) => field.name, issues), issues }
}

function readFields(
  schema: ParsedSchema,
  owner: ParsedEntity | ParsedBlock,
  input: Record<string, unknown>,
  prefix: string,
  keyOf: (field: ParsedField) => string,
  issues: Issue[],
): Record<string, unknown> {
  const data: Record<string, unknown> = {}
  for (const [name, value] of Object.entries(input)) {
    if (value === undefined) continue
    const field = owner.fields.get(name)
    if (!field) issues.push({ path: prefix + name, message: `there is no field named "${name}"` })
    else data[keyOf(field)] = readValue(schema, field, value, prefix + name, issues)
  }
  return data
}

function readValue(schema: ParsedSchema, field: ParsedField, value: unknown, path: string, issues: Issue[]): unknown {
  const reject = (message: string, at = path) => void issues.push({ path: at, message })
  const isList = field.type === "blocks" || (field.type === "relation" && field.many)
  if (value === null) return isList ? [] : null

  switch (field.type) {
    case "text":
      if (field.unique && typeof value === "string" && value.length > MAX_UNIQUE_TEXT)
        return reject(`must be at most ${MAX_UNIQUE_TEXT} characters, because it is unique`)
      return isStorableText(value) ? value : reject("must be text without NUL characters")
    case "slug":
      return isStorableText(value) && value !== "" && slugify(value) === value
        ? value
        : reject('must be a slug, such as "my-first-post"')
    case "select":
      return field.options.includes(value as string) ? value : reject(`must be one of: ${field.options.join(", ")}`)
    case "number":
      return Number.isFinite(value) ? value : reject("must be a number")
    case "boolean":
      return typeof value === "boolean" ? value : reject("must be true or false")
    case "date":
      return normalizeDate(value) ?? reject('must be a date such as "2026-01-31", or a time with a timezone')
    case "richtext":
      return isObject(value) && value.type === "doc" && isJson(value) ? value : reject("must be a rich text document")
    case "json":
      return isJson(value) ? value : reject("must be JSON without NUL characters")
    case "media":
      return readRef(value) ?? reject("must be a media id")
    case "relation": {
      if (!field.many) return readRef(value) ?? reject("must be an entry id")
      if (!Array.isArray(value)) return reject("must be a list of entry ids")
      const ids = value.map((item, n) => readRef(item) ?? reject("must be an entry id", `${path}.${n}`))
      return [...new Set(ids)]
    }
    case "blocks": {
      if (!Array.isArray(value)) return reject("must be a list of blocks")
      const seen = new Set<string>()
      return value.map((item, n) => readBlock(schema, field.allow, item, `${path}.${n}`, seen, issues))
    }
  }
}

function readBlock(
  schema: ParsedSchema,
  allow: readonly string[],
  item: unknown,
  path: string,
  seen: Set<string>,
  issues: Issue[],
): StoredBlock | undefined {
  if (!isObject(item)) return void issues.push({ path, message: "must be a block" })
  const { type, id = crypto.randomUUID(), ...values } = item
  const block = typeof type === "string" && allow.includes(type) ? schema.blocks.get(type) : undefined
  if (!block) return void issues.push({ path: `${path}.type`, message: `must be one of: ${allow.join(", ")}` })
  if (!isStorableText(id) || id === "") return void issues.push({ path: `${path}.id`, message: "must be text" })
  if (seen.has(id)) return void issues.push({ path: `${path}.id`, message: "is used by another block in this list" })
  seen.add(id)
  return { i: id, b: block.id, f: readFields(schema, block, values, `${path}.`, (field) => field.id, issues) }
}

/** Lists required fields that have no value. `data` is in the form returned by `validateEntry`. */
export function missingRequired(schema: ParsedSchema, entity: ParsedEntity, data: Record<string, unknown>): Issue[] {
  const issues: Issue[] = []
  for (const field of entity.fields.values()) {
    const value = data[field.name]
    if (field.required && isBlank(value)) issues.push({ path: field.name, message: "is required" })
    if (field.type !== "blocks") continue
    for (const [n, item] of ((value ?? []) as StoredBlock[]).entries())
      for (const inner of schema.blocksById.get(item.b)?.fields.values() ?? [])
        if (inner.required && isBlank(item.f[inner.id]))
          issues.push({ path: `${field.name}.${n}.${inner.name}`, message: "is required" })
  }
  return issues
}

/** True if a required field with this value counts as not filled in. */
export function isBlank(value: unknown): boolean {
  if (typeof value === "string") return value.trim() === ""
  return value === null || value === undefined || (Array.isArray(value) && value.length === 0)
}

function readRef(value: unknown): string | undefined {
  const id = isObject(value) ? value.id : value
  return isStorableText(id) && id !== "" ? id : undefined
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value) && !(value instanceof Date)
}

function isJson(value: unknown): boolean {
  if (value === null || typeof value === "boolean") return true
  if (typeof value === "string") return isStorableText(value)
  if (typeof value === "number") return Number.isFinite(value)
  if (Array.isArray(value)) return value.every(isJson)
  return isObject(value) && Object.entries(value).every(([key, item]) => isStorableText(key) && isJson(item))
}
