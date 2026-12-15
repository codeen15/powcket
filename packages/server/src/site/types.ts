import type { ParsedBlock, ParsedEntity, ParsedField, ParsedSchema } from "@powcket/schema/validate"
import { didYouMean } from "./problems.ts"

/** What a path leads to. A block knows the blocks field it is in, for messages. */
export type ValueType =
  | { kind: "entry" | "entries"; entity: ParsedEntity }
  | { kind: "block" | "blocks"; types: ParsedBlock[]; in: string }
  | { kind: "file" | "text" | "number" | "boolean" | "date" | "richtext" | "json" }

/** What a query has to include, in the API's own shape. */
export type Include = { [field: string]: true | { include: Include } }

/**
 * Where a value comes from: the include of the query that reads it, and the relation, media and blocks fields on the
 * way there. Using something further away adds to that include.
 */
export type Origin = {
  root: Include
  path: string[]
  /** Relations, files and blocks fields on the way, which the API limits to 3. */
  links: number
  /**
   * Whether this is inside a blocks field, whose relations and files the API fills one link deep when the field is
   * included: "at" in a block, then "linked" past one of its relations. `path` ends at the blocks field.
   */
  blocks: "no" | "at" | "linked"
}

/** A name in scope. Values from site.json and text a component takes come from nowhere that has to be included. */
export type Variable = { type: ValueType; origin: Origin | null }
export type Scope = ReadonlyMap<string, Variable>

export const MAX_LINKS = 3
const FILE_FIELDS: Record<string, ValueType["kind"]> = { url: "text", name: "text", alt: "text", type: "text", width: "number", height: "number", size: "number" }
const SYSTEM_FIELDS: Record<string, ValueType["kind"]> = { id: "text", createdAt: "date", updatedAt: "date", publishedAt: "date" }

/** What a field holds. */
export function typeOfField(schema: ParsedSchema, field: ParsedField): ValueType {
  switch (field.type) {
    case "text":
    case "slug":
    case "select":
      return { kind: "text" }
    case "media":
      return { kind: "file" }
    case "relation":
      return { kind: field.many ? "entries" : "entry", entity: schema.entities.get(field.to)! }
    case "blocks":
      return { kind: "blocks", types: field.allow.map((name) => schema.blocks.get(name)!), in: field.name }
    default:
      return { kind: field.type }
  }
}

/** Such as `an entry of "authors"`, to finish a sentence that starts with "is". */
export function describeType(type: ValueType): string {
  switch (type.kind) {
    case "entry":
      return `an entry of "${type.entity.name}"`
    case "entries":
    case "blocks":
      return "a list"
    case "block":
      return "a block"
    case "file":
      return "a file"
    case "number":
      return "a number"
    case "boolean":
      return "yes or no"
    case "date":
      return "a date"
    case "richtext":
      return "formatted text"
    case "json":
      return "JSON"
    case "text":
      return "text"
  }
}

export const sameType = (a: ValueType, b: ValueType): boolean =>
  a.kind === b.kind && (!("entity" in a) || !("entity" in b) || a.entity === b.entity)

/** The name of the first field of an entry that can be shown as text, for examples in messages. */
export function exampleField(entity: ParsedEntity): string {
  return [...entity.fields.values()].find((field) => ["text", "slug", "select"].includes(field.type))?.name ?? "id"
}

/** A step past a name, and what to include for it. */
type Step = { type: ValueType; include: "link" | "blocks" | null }

export type Resolved = { type: ValueType; origin: Origin | null }

/**
 * Follows a path from a name in scope, and adds what has to be included to reach it. `source` is the path as it was
 * written, for messages. Returns a message instead if the path leads nowhere.
 */
export function resolvePath(
  schema: ParsedSchema,
  scope: Scope,
  names: string[],
  singletons: (name: string) => Origin,
): Resolved | string {
  const [first, ...rest] = names
  let variable = scope.get(first!)
  if (!variable) {
    const singleton = schema.entities.get(first!)
    if (singleton?.kind === "singleton") variable = { type: { kind: "entry", entity: singleton }, origin: singletons(first!) }
    else if (first === "site") {
      if (rest.length === 1 && (rest[0] === "name" || rest[0] === "url")) return { type: { kind: "text" }, origin: null }
      return `site has name and url.`
    } else if (singleton) {
      const item = first!.length > 1 && first!.endsWith("s") ? first!.slice(0, -1) : "item"
      return `"${first}" is a collection. Use pw-each="${item} in ${first}" to show its entries.`
    } else {
      const known = [...scope.keys(), ...[...schema.entities.values()].map((entity) => entity.name)]
      return `Nothing here is called "${first}".${didYouMean(first!, known)}`
    }
  }
  let { type } = variable
  let origin = variable.origin
  for (const [n, name] of rest.entries()) {
    const step = stepInto(schema, type, name, names.slice(0, n + 1))
    if (typeof step === "string") return step
    type = step.type
    if (origin && step.include) {
      const next = follow(origin, name, step.include)
      if (typeof next === "string") return next
      origin = next
    }
  }
  return { type, origin }
}

function stepInto(schema: ParsedSchema, type: ValueType, name: string, before: string[]): Step | string {
  const written = `{${before.join(".")}}`
  const last = before.at(-1)!
  switch (type.kind) {
    case "entry": {
      const system = SYSTEM_FIELDS[name]
      if (system) return { type: { kind: system } as ValueType, include: null }
      const field = type.entity.fields.get(name)
      if (!field) return `"${type.entity.name}" has no field "${name}".${didYouMean(name, [...type.entity.fields.keys()])}`
      const next = typeOfField(schema, field)
      const include = field.type === "relation" || field.type === "media" ? "link" : field.type === "blocks" ? "blocks" : null
      return { type: next, include }
    }
    case "block": {
      if (name === "id" || name === "type") return { type: { kind: "text" }, include: null }
      const fields = type.types.flatMap((block) => block.fields.get(name) ?? [])
      if (fields.length === 0) {
        const all = new Set(type.types.flatMap((block) => [...block.fields.keys()]))
        return `No block in "${type.in}" has a field "${name}".${didYouMean(name, all)}`
      }
      const found = fields.map((field) => typeOfField(schema, field))
      if (!found.every((other) => sameType(other, found[0]!))) return `The blocks in "${type.in}" have different kinds of "${name}".`
      const field = fields[0]!
      return { type: found[0]!, include: field.type === "relation" || field.type === "media" ? "link" : null }
    }
    case "file": {
      const kind = FILE_FIELDS[name]
      return kind ? { type: { kind } as ValueType, include: null } : "A file has url, alt, name, type, width, height and size."
    }
    case "entries":
    case "blocks":
      return `${written} is a list. Use pw-each="item in ${before.join(".")}".`
    default:
      return `"${last}" is ${describeType(type)}, so it has nothing called "${name}".`
  }
}

/** The origin one field further, after adding it to what has to be included. */
function follow(origin: Origin, field: string, kind: "link" | "blocks"): Origin | string {
  if (origin.blocks === "linked") return INSIDE_BLOCKS
  if (origin.blocks === "at") {
    markPath(origin.root, origin.path)
    return { ...origin, blocks: "linked" }
  }
  const links = origin.links + 1
  if (links > MAX_LINKS) return `This goes through ${links} links, and powcket follows ${MAX_LINKS}.`
  const path = [...origin.path, field]
  if (kind === "link") markPath(origin.root, path)
  return { root: origin.root, path, links, blocks: kind === "blocks" ? "at" : "no" }
}

const INSIDE_BLOCKS = "Inside blocks, powcket follows one link, and this goes through 2."

/** Makes sure `include` reaches the end of `path`. */
export function markPath(include: Include, path: string[]): void {
  let level = include
  for (const [n, field] of path.entries()) {
    const existing = level[field]
    if (n === path.length - 1) {
      level[field] ??= true
      return
    }
    if (existing === undefined || existing === true) level[field] = { include: {} }
    level = (level[field] as { include: Include }).include
  }
}

/** Adds what a component needs of a value to where that value comes from. Returns a message if that is too far. */
export function addNeeds(origin: Origin, needs: Include): string | null {
  if (Object.keys(needs).length === 0) return null
  if (origin.blocks === "linked") return INSIDE_BLOCKS
  if (origin.blocks === "at") {
    markPath(origin.root, origin.path)
    return null
  }
  const links = origin.links + depthOf(needs)
  if (links > MAX_LINKS) return `This goes through ${links} links, and powcket follows ${MAX_LINKS}.`
  let level = origin.root
  for (const field of origin.path) {
    const existing = level[field]
    if (existing === undefined || existing === true) level[field] = { include: {} }
    level = (level[field] as { include: Include }).include
  }
  mergeInclude(level, needs)
  return null
}

export function mergeInclude(into: Include, from: Include): void {
  for (const [field, value] of Object.entries(from)) {
    const existing = into[field]
    if (value === true) into[field] ??= true
    else if (existing === undefined || existing === true) into[field] = { include: structuredClone(value.include) }
    else mergeInclude(existing.include, value.include)
  }
}

function depthOf(include: Include): number {
  return Math.max(0, ...Object.values(include).map((value) => (value === true ? 1 : 1 + depthOf(value.include))))
}
