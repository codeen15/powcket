import type { SchemaDef } from "@powcket/schema"
import { readSchemaSource } from "./read.ts"

const MAX_WIDTH = 100
const ID_CHARACTERS = "abcdefghijklmnopqrstuvwxyz0123456789"

/** What `powcket dev` writes when there is no schema file yet. */
export const STARTER_FILE = `import { defineSchema } from "@powcket/schema"

export const schema = defineSchema({
  collections: {},
})

export type Schema = typeof schema
`

/** Writes a schema as the object literal that goes inside `defineSchema(...)`. */
export function formatSchema(schema: SchemaDef): string {
  return formatValue(schema, "", 0)
}

/** Replaces the schema in a file's text. Everything outside the object literal stays exactly as it is. */
export function replaceSchema(text: string, schema: SchemaDef): string {
  const { start, end } = readSchemaSource(text)
  const literal = formatSchema(schema)
  const newline = text.includes("\r\n") ? "\r\n" : "\n"
  return text.slice(0, start) + literal.replaceAll("\n", newline) + text.slice(end)
}

/** `used` is how much of the first line is already taken, apart from the indent. */
function formatValue(value: unknown, indent: string, used: number): string {
  if (typeof value !== "object" || value === null) return JSON.stringify(value)
  const isList = Array.isArray(value)
  const [open, close] = isList ? ["[", "]"] : ["{", "}"]
  const entries = isList ? value.map((item) => ["", item] as const) : sortedEntries(value)
  if (entries.length === 0) return open + close

  const hasObjects = entries.some(([, item]) => typeof item === "object" && item !== null && !Array.isArray(item))
  if (!hasObjects) {
    const items = entries.map(([key, item]) => key + formatValue(item, "", -Infinity)).join(", ")
    const line = isList ? `[${items}]` : `{ ${items} }`
    if (indent.length + used + line.length + 1 <= MAX_WIDTH) return line
  }
  const inner = `${indent}  `
  const lines = entries.map(([key, item]) => `${inner}${key}${formatValue(item, inner, key.length)},\n`)
  return `${open}\n${lines.join("")}${indent}${close}`
}

/** Entries with their formatted keys. The id comes first, because it belongs to the name before it. */
function sortedEntries(object: object): [string, unknown][] {
  const entries = Object.entries(object).filter(([, value]) => value !== undefined)
  const isId = ([key, value]: [string, unknown]) => key === "id" && typeof value === "string"
  return [...entries.filter(isId), ...entries.filter((entry) => !isId(entry))].map(([key, value]) => [
    `${/^[A-Za-z_$][\w$]*$/.test(key) ? key : JSON.stringify(key)}: `,
    value,
  ])
}

/** Gives everything without an id a new one. `added` lists where. Tolerates schemas that aren't valid yet. */
export function fillMissingIds(schema: SchemaDef): { schema: SchemaDef; added: string[] } {
  const added: string[] = []
  const filled = structuredClone(schema) as Record<string, any>

  const fill = (group: unknown, path: string, prefix: string, taken: Set<string>) => {
    if (!isObject(group)) return
    for (const item of Object.values(group)) if (isObject(item) && typeof item.id === "string") taken.add(item.id)
    for (const [name, item] of Object.entries(group)) {
      if (!isObject(item)) continue
      if (item.id === undefined) {
        group[name] = { ...item, id: newId(prefix, taken) }
        added.push(`${path}.${name}`)
      }
      if (prefix !== "f") fill(item.fields, `${path}.${name}.fields`, "f", new Set())
    }
  }
  const taken = new Set<string>()
  fill(filled.collections, "collections", "c", taken)
  fill(filled.singletons, "singletons", "s", taken)
  fill(filled.blocks, "blocks", "b", taken)
  return { schema: filled as SchemaDef, added }
}

function newId(prefix: string, taken: Set<string>): string {
  for (;;) {
    const id = `${prefix}_${randomCharacters(6)}`
    if (taken.has(id)) continue
    taken.add(id)
    return id
  }
}

/** Random lowercase letters and digits. */
export function randomCharacters(length: number): string {
  const bytes = crypto.getRandomValues(new Uint32Array(length))
  return Array.from(bytes, (byte) => ID_CHARACTERS[byte % ID_CHARACTERS.length]).join("")
}

function isObject(value: unknown): value is Record<string, any> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}
