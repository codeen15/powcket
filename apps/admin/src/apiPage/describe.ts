import type { BlockDef, EntityDef, Field, SchemaDef } from "@powcket/schema"
import { typeLabel } from "../schema/label.ts"

/** What is asked for: drafts or published content, and whether files and linked entries come with it. */
export type Options = { drafts: boolean; included: boolean }
export type ApiTarget = { kind: "collection" | "singleton"; name: string }
export type ApiQuery = { where?: { id: string }; include?: Record<string, true>; stage?: "draft"; limit?: 1 }
/** One line of the list of fields: what it is called, its type in the answer, and what that is. */
export type FieldRow = { name: string; type: string; note: string }

const holdsMore = (field: Field) => field.type === "media" || field.type === "relation" || field.type === "blocks"

/** True if `include` can do something for this type. */
export function canInclude(entity: EntityDef): boolean {
  return Object.values(entity.fields).some(holdsMore)
}

export function queryOf(entity: EntityDef, { kind, entry, drafts, included }: Options & { kind: ApiTarget["kind"]; entry?: string | undefined }): ApiQuery {
  const names = Object.entries(entity.fields).flatMap(([name, field]) => (holdsMore(field) ? [name] : []))
  return {
    ...(entry === undefined ? {} : { where: { id: entry } }),
    ...(included && names.length > 0 ? { include: Object.fromEntries(names.map((name) => [name, true as const])) } : {}),
    ...(drafts ? { stage: "draft" as const } : {}),
    ...(kind === "collection" ? { limit: 1 as const } : {}),
  }
}

const isEmpty = (query: ApiQuery) => Object.keys(query).length === 0
const pathOf = ({ kind, name }: ApiTarget) => `/api/${kind === "collection" ? "content" : "singletons"}/${name}`

export function requestPath(target: ApiTarget, query: ApiQuery): string {
  return isEmpty(query) ? pathOf(target) : `${pathOf(target)}?q=${encodeURIComponent(JSON.stringify(query))}`
}

/**
 * The request for a terminal. curl encodes the query, so it stays readable. The entry's id comes from the admin's
 * address, which a link can fill in, so a single quote in it is ended and escaped rather than ending the argument.
 */
export function curlCode(base: string, target: ApiTarget, query: ApiQuery): string {
  const lines = [`curl ${isEmpty(query) ? "" : "-G "}"${base}${pathOf(target)}"`, `-H "Authorization: Bearer $POWCKET_TOKEN"`]
  if (!isEmpty(query)) lines.push(`--data-urlencode ${shellQuoted(`q=${JSON.stringify(query)}`)}`)
  return lines.join(" \\\n  ")
}

/** Text as one argument for a POSIX shell: between single quotes, where only a single quote needs care. */
const shellQuoted = (text: string) => `'${text.replaceAll("'", `'\\''`)}'`

export function sdkCode({ kind, name }: ApiTarget, query: ApiQuery): string {
  const options = isEmpty(query) ? "" : `{\n${Object.entries(query).map(([key, value]) => `  ${key}: ${literal(value)},\n`).join("")}}`
  return kind === "collection" ? `const entries = await cms.${name}.find(${options})` : `const entry = await cms.${name}.get(${options})`
}

/** A value as TypeScript. Names in a schema are only letters and digits, so keys need no quotes. */
function literal(value: unknown): string {
  if (typeof value !== "object" || value === null) return JSON.stringify(value)
  return `{ ${Object.entries(value).map(([key, inner]) => `${key}: ${literal(inner)}`).join(", ")} }`
}

/** What every entry has besides its own fields, in the order the server sends it. */
export function systemRows(drafts: boolean): FieldRow[] {
  const rows = [
    { name: "id", type: "string", note: "Never changes" },
    { name: "version", type: "number", note: "Goes up each time the entry is saved" },
    { name: "createdAt", type: "string", note: "A date and time in UTC" },
    { name: "updatedAt", type: "string", note: "When it was last saved" },
    { name: "publishedAt", type: "string | null", note: "When it was first published" },
  ]
  if (drafts)
    rows.push(
      { name: "publishedVersion", type: "number | null", note: "The version that is live. Only in drafts" },
      { name: "updatedBy", type: "{ kind, name } | null", note: "Who saved it last. Only in drafts" },
    )
  return rows
}

export function fieldRow(name: string, field: Field, options: Options, schema: SchemaDef): FieldRow {
  const { type, note } = describe(field, options, schema)
  const isList = field.type === "blocks" || (field.type === "relation" && field.many === true)
  // What a file or relation points to may have been deleted, so once included it can be null even when required.
  const mayBeGone = options.included && (field.type === "media" || field.type === "relation")
  const canBeNull = !isList && (mayBeGone || options.drafts || !field.required)
  return { name, type: canBeNull ? `${type} | null` : type, note }
}

function describe(field: Field, { included }: Options, schema: SchemaDef): { type: string; note: string } {
  switch (field.type) {
    case "text":
      return { type: "string", note: "Text" }
    case "slug":
      return { type: "string", note: "Part of a web address" }
    case "number":
      return { type: "number", note: "A number" }
    case "boolean":
      return { type: "boolean", note: "true or false" }
    case "date":
      return { type: "string", note: "A date and time in UTC" }
    case "select":
      return { type: field.options.map((option) => JSON.stringify(option)).join(" | "), note: "One of these options" }
    case "richtext":
      return { type: "{ type, content }", note: "A formatted document. The SDK's toHTML and <RichText> draw it" }
    case "json":
      return { type: "JSON", note: "Whatever was saved" }
    case "media":
      return included
        ? { type: "{ id, url, name, type, size, width, height, alt }", note: "The file. null if it was deleted" }
        : { type: "{ id }", note: "Only the file's id. Include it to get its url" }
    case "relation": {
      const many = field.many ? "[]" : ""
      return included
        ? { type: `${field.to} entry${many}`, note: `With the fields of ${typeLabel(schema, field.to)}` }
        : { type: `{ id }${many}`, note: `Only the id. Include it to get the fields of ${typeLabel(schema, field.to)}` }
    }
    case "blocks":
      return { type: "block[]", note: "In the order the editor chose, see Blocks below" }
  }
}

/** The block types this type's entries can hold, each once, with the names of the fields that allow it. */
export function blocksOf(schema: SchemaDef, entity: EntityDef): { name: string; block: BlockDef; usedIn: string[] }[] {
  const found = new Map<string, string[]>()
  for (const [fieldName, field] of Object.entries(entity.fields))
    if (field.type === "blocks") for (const name of field.allow) found.set(name, [...(found.get(name) ?? []), fieldName])
  return [...found].flatMap(([name, usedIn]) => {
    const block = schema.blocks?.[name]
    return block ? [{ name, block, usedIn }] : []
  })
}
