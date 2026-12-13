import type { SchemaDef } from "@powcket/schema"
import { readSchemaSource } from "./read.ts"

const MAX_WIDTH = 100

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
