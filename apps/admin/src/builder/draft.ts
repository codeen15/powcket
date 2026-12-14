import type { BlockDef, EntityDef, Field, SchemaDef } from "@powcket/schema"
import { menuById, newId, parseSchema, renamePreviewFields, sameMenu, SchemaError, type Issue } from "@powcket/schema/validate"
import { labelOf as wordsOf } from "../schema/label.ts"
import { placeTypes } from "./menu.ts"
import { nameFromLabel } from "./names.ts"

/**
 * The builder's working copy of the schema. Every operation takes a schema and returns a new one, never changing
 * the one it was given, and keeps the order of types and fields, because order is part of the schema.
 */

export type Group = "collections" | "singletons" | "blocks"
export type TypeRef = { group: Group; name: string }

type Type = EntityDef | BlockDef
type Fields = Record<string, Field>

const MAX_NAME = 30
const MAX_LABEL = 60
const ID_PREFIX = { collections: "c", singletons: "s", blocks: "b" } as const

// --- Types

/** Adds a type with no fields. Its name comes from the label, and is changed if another type has it. */
export function addType(schema: SchemaDef, group: Group, label: string): { schema: SchemaDef; name: string } {
  const types = typesOf(schema, group)
  const taken = new Set(Object.keys(sharedNames(schema, group)).map((name) => name.toLowerCase()))
  const name = freeName(nameFromLabel(label), taken)
  const type: Type = { id: newId(ID_PREFIX[group], idsIn(schema)), ...labelOf(label), fields: {} }
  return { schema: { ...schema, [group]: { ...types, [name]: type } }, name }
}

/**
 * Gives a type a new name, in the same place. Relations to a collection, the allow lists of a blocks field and the menu
 * groups follow it.
 * Does nothing when the name is the same, or another type in the group already has it.
 */
export function renameType(schema: SchemaDef, ref: TypeRef, name: string): SchemaDef {
  typeOf(schema, ref)
  if (name === ref.name || Object.hasOwn(sharedNames(schema, ref.group), name)) return schema
  const renamed = { ...schema, [ref.group]: swapKey(typesOf(schema, ref.group), ref.name, name) }
  if (schema.menu && ref.group !== "blocks")
    renamed.menu = schema.menu.map((group) => ({ ...group, items: group.items.map((item) => (item === ref.name ? name : item)) }))
  return mapFields(renamed, (field) => {
    if (ref.group === "collections" && field.type === "relation" && field.to === ref.name) return { ...field, to: name }
    if (ref.group === "blocks" && field.type === "blocks" && field.allow.includes(ref.name))
      return { ...field, allow: field.allow.map((block) => (block === ref.name ? name : block)) }
    return field
  })
}

/** Changes the label, icon or preview page. An empty string takes it away. What is left out stays as it is. */
export function setTypeSettings(schema: SchemaDef, ref: TypeRef, settings: { label?: string; icon?: string; previewUrl?: string }): SchemaDef {
  const type: Record<string, unknown> = { ...typeOf(schema, ref) }
  for (const [key, value] of Object.entries(settings)) {
    if (value === undefined) continue
    if (value === "") delete type[key]
    else type[key] = value
  }
  return replaceType(schema, ref, type as Type)
}

/**
 * Removes a type. A block also leaves every allow list, and any other type its menu group. A collection that relations point to is refused, and the
 * fields that point to it are named, such as "Author on News".
 */
export function deleteType(schema: SchemaDef, ref: TypeRef): { schema: SchemaDef } | { refusedBy: string[] } {
  typeOf(schema, ref)
  if (ref.group === "collections") {
    const refusedBy: string[] = []
    forEachField(schema, (field, name, owner, ownerRef) => {
      if (field.type !== "relation" || field.to !== ref.name) return
      if (ownerRef.group === "collections" && ownerRef.name === ref.name) return // It goes with the collection
      refusedBy.push(`${field.label ?? wordsOf(name)} on ${owner.label ?? wordsOf(ownerRef.name)}`)
    })
    if (refusedBy.length > 0) return { refusedBy }
  }

  const { [ref.name]: _removed, ...rest } = typesOf(schema, ref.group)
  const without: Record<string, unknown> = { ...schema }
  // An optional group that was emptied goes, so a file with none doesn't gain an empty one
  if (Object.keys(rest).length === 0 && ref.group !== "collections") delete without[ref.group]
  else without[ref.group] = rest
  const result = mapFields(without as SchemaDef, (field) => {
    if (ref.group !== "blocks" || field.type !== "blocks" || !field.allow.includes(ref.name)) return field
    return { ...field, allow: field.allow.filter((block) => block !== ref.name) }
  })
  return { schema: ref.group === "blocks" ? result : placeTypes(result, [ref.name], null) }
}

// --- Fields

/** Adds a field at the end, with the settings it needs to be valid. A blocks field can't go in a block. */
export function addField(schema: SchemaDef, ref: TypeRef, type: Field["type"], label: string): { schema: SchemaDef; name: string } {
  if (ref.group === "blocks" && type === "blocks") throw new Error("A block can't have a blocks field")
  const fields = fieldsOf(schema, ref)
  const name = freeName(nameFromLabel(label), new Set(Object.keys(fields).map((existing) => existing.toLowerCase())))
  const field = { id: newId("f", idsIn(schema)), type, ...labelOf(label), ...defaultsFor(schema, type) } as Field
  return { schema: replaceFields(schema, ref, { ...fields, [name]: field }), name }
}

/**
 * Gives a field a new name, in the same place. Slugs of the same type that take their value from it follow, and so
 * does the preview page.
 */
export function renameField(schema: SchemaDef, ref: TypeRef, from: string, to: string): SchemaDef {
  const fields = fieldsOf(schema, ref)
  if (!Object.hasOwn(fields, from)) throw new Error(`There is no field named "${from}"`)
  if (from === to || Object.hasOwn(fields, to)) return schema
  const renamed = Object.fromEntries(
    Object.entries(swapKey(fields, from, to)).map(([name, field]) => [
      name,
      field.type === "slug" && field.from === from ? { ...field, from: to } : field,
    ]),
  )
  const result = replaceFields(schema, ref, renamed)
  const { previewUrl } = typeOf(schema, ref) as EntityDef
  if (previewUrl === undefined) return result
  return setTypeSettings(result, ref, { previewUrl: renamePreviewFields(previewUrl, (name) => (name === from ? to : name)) })
}

/** Replaces a field's settings. It keeps its place, and its id when the new settings have none. */
export function updateField(schema: SchemaDef, ref: TypeRef, name: string, field: Field): SchemaDef {
  const fields = fieldsOf(schema, ref)
  const existing = fields[name]
  if (!existing) throw new Error(`There is no field named "${name}"`)
  const id = field.id ?? existing.id
  return replaceFields(schema, ref, { ...fields, [name]: id === undefined ? field : { ...field, id } })
}

/**
 * Gives a field another type, in the same place. It keeps its id, label and Required, and its other settings start
 * again from the new type's defaults, as for a new field. A slug that took its value from it no longer does when it
 * stops being text. A blocks field can't go in a block.
 */
export function changeFieldType(schema: SchemaDef, ref: TypeRef, name: string, type: Field["type"]): SchemaDef {
  if (ref.group === "blocks" && type === "blocks") throw new Error("A block can't have a blocks field")
  const fields = fieldsOf(schema, ref)
  const existing = fields[name]
  if (!existing) throw new Error(`There is no field named "${name}"`)
  if (existing.type === type) return schema
  const { id, label, required } = existing
  const field = {
    ...(id === undefined ? {} : { id }),
    type,
    ...(label === undefined ? {} : { label }),
    ...(required === undefined ? {} : { required }),
    ...defaultsFor(schema, type),
  } as Field
  const changed = { ...fields, [name]: field }
  return replaceFields(schema, ref, type === "text" ? changed : withoutSource(changed, name))
}

/** Removes a field. Slugs that took their value from it no longer do. A preview page that uses it then has an issue. */
export function deleteField(schema: SchemaDef, ref: TypeRef, name: string): SchemaDef {
  const { [name]: _removed, ...rest } = fieldsOf(schema, ref)
  return replaceFields(schema, ref, withoutSource(rest, name))
}

/** Puts a field at a place in the order (0 is first). A place past either end means that end. */
export function moveField(schema: SchemaDef, ref: TypeRef, name: string, toIndex: number): SchemaDef {
  const fields = fieldsOf(schema, ref)
  const entry = Object.entries(fields).find(([existing]) => existing === name)
  if (!entry) throw new Error(`There is no field named "${name}"`)
  const others = Object.entries(fields).filter(([existing]) => existing !== name)
  others.splice(Math.min(Math.max(Math.trunc(toIndex), 0), others.length), 0, entry)
  return replaceFields(schema, ref, Object.fromEntries(others))
}

// --- Checks

/** What is wrong with the schema as it stands: the same problems the server would refuse it for. */
export function issuesOf(schema: SchemaDef): Issue[] {
  try {
    parseSchema(schema)
    return []
  } catch (error) {
    if (error instanceof SchemaError) return error.issues
    throw error
  }
}

/**
 * How many things differ from the saved schema: types and fields (found by id, so a rename is one change) that were
 * added, removed or changed, plus one for each type whose fields are in another order, and one for the menu groups.
 */
export function countChanges(base: SchemaDef, current: SchemaDef): number {
  const before = indexTypes(base)
  const after = indexTypes(current)
  let count = 0
  for (const [key, entry] of after) {
    const old = before.get(key)
    if (!old) {
      count++
      continue
    }
    if (typeKey(old) !== typeKey(entry)) count++

    const oldFields = indexFields(old)
    const newFields = indexFields(entry)
    for (const [fieldKey, field] of newFields) {
      const oldField = oldFields.get(fieldKey)
      if (!oldField || fieldShape(oldField, old) !== fieldShape(field, entry)) count++
    }
    for (const fieldKey of oldFields.keys()) if (!newFields.has(fieldKey)) count++

    const kept = [...oldFields.keys()].filter((fieldKey) => newFields.has(fieldKey))
    if (kept.join("\n") !== [...newFields.keys()].filter((fieldKey) => oldFields.has(fieldKey)).join("\n")) count++
  }
  for (const key of before.keys()) if (!after.has(key)) count++
  // A deleted type also leaves its menu group, which is no change of its own
  const kept = new Set(Object.entries(sharedNames(current, "collections")).map(([name, type]) => type.id ?? name))
  if (!sameMenu(menuById(base, (id) => kept.has(id)), menuById(current))) count++
  return count
}

// --- Internals

type Indexed = { group: Group; name: string; type: Type; schema: SchemaDef }
type FieldEntry = { name: string; field: Field }

function indexTypes(schema: SchemaDef): Map<string, Indexed> {
  const index = new Map<string, Indexed>()
  for (const group of ["collections", "singletons", "blocks"] as const)
    for (const [name, type] of Object.entries(typesOf(schema, group)))
      index.set(type.id ?? `${group}.${name}`, { group, name, type, schema })
  return index
}

function indexFields(owner: Indexed): Map<string, FieldEntry> {
  return new Map(Object.entries(owner.type.fields as Fields).map(([name, field]) => [field.id ?? name, { name, field }]))
}

function typeKey({ group, name, type }: Indexed): string {
  const { fields, ...settings } = type as EntityDef
  // Fields in the preview page are named by id, so renaming one is only a change to that field.
  if (settings.previewUrl !== undefined)
    settings.previewUrl = renamePreviewFields(settings.previewUrl, (field) => (Object.hasOwn(fields, field) ? fields[field]!.id : undefined) ?? field)
  return canonical({ group, name, ...settings })
}

/** A field as it is compared. What it points at is named by id, so renaming the target is not a change to it. */
function fieldShape({ name, field }: FieldEntry, owner: Indexed): string {
  const shaped: Record<string, unknown> = { ...field, name }
  const { schema } = owner
  if (field.type === "relation") shaped.to = schema.collections[field.to]?.id ?? field.to
  if (field.type === "blocks") shaped.allow = field.allow.map((block) => schema.blocks?.[block]?.id ?? block)
  if (field.type === "slug" && field.from !== undefined)
    shaped.from = (owner.type.fields as Fields)[field.from]?.id ?? field.from
  return canonical(shaped)
}

function canonical(value: unknown): string {
  return JSON.stringify(value, (_key, item) =>
    item && typeof item === "object" && !Array.isArray(item)
      ? Object.fromEntries(Object.entries(item).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
      : item,
  )
}

function typesOf(schema: SchemaDef, group: Group): Record<string, Type> {
  return (schema[group] ?? {}) as Record<string, Type>
}

/** The types whose names can't repeat one in this group: collections and singletons share theirs. */
function sharedNames(schema: SchemaDef, group: Group): Record<string, Type> {
  return group === "blocks"
    ? typesOf(schema, "blocks")
    : { ...typesOf(schema, "collections"), ...typesOf(schema, "singletons") }
}

function typeOf(schema: SchemaDef, ref: TypeRef): Type {
  const types = typesOf(schema, ref.group)
  const type = Object.hasOwn(types, ref.name) ? types[ref.name] : undefined
  if (!type) throw new Error(`There is no ${ref.group} type named "${ref.name}"`)
  return type
}

function fieldsOf(schema: SchemaDef, ref: TypeRef): Fields {
  return typeOf(schema, ref).fields as Fields
}

function replaceType(schema: SchemaDef, ref: TypeRef, type: Type): SchemaDef {
  return { ...schema, [ref.group]: { ...typesOf(schema, ref.group), [ref.name]: type } }
}

function replaceFields(schema: SchemaDef, ref: TypeRef, fields: Fields): SchemaDef {
  return replaceType(schema, ref, { ...typeOf(schema, ref), fields } as Type)
}

/** The fields, with no slug taking its value from `source` any more. */
function withoutSource(fields: Fields, source: string): Fields {
  return Object.fromEntries(
    Object.entries(fields).map(([name, field]) => {
      if (field.type !== "slug" || field.from !== source) return [name, field]
      const { from: _from, ...slug } = field
      return [name, slug as Field]
    }),
  )
}

/** Every field of every type, with the type it is in. */
function forEachField(schema: SchemaDef, visit: (field: Field, name: string, owner: Type, ref: TypeRef) => void): void {
  for (const group of ["collections", "singletons", "blocks"] as const)
    for (const [typeName, type] of Object.entries(typesOf(schema, group)))
      for (const [name, field] of Object.entries(type.fields as Fields)) visit(field, name, type, { group, name: typeName })
}

function mapFields(schema: SchemaDef, change: (field: Field) => Field): SchemaDef {
  const result: Record<string, unknown> = { ...schema }
  for (const group of ["collections", "singletons", "blocks"] as const) {
    if (!schema[group]) continue
    result[group] = Object.fromEntries(
      Object.entries(typesOf(schema, group)).map(([name, type]) => [
        name,
        { ...type, fields: Object.fromEntries(Object.entries(type.fields as Fields).map(([key, field]) => [key, change(field)])) },
      ]),
    )
  }
  return result as SchemaDef
}

/** The same object with one key renamed, in the same place. */
function swapKey<T>(object: Record<string, T>, from: string, to: string): Record<string, T> {
  return Object.fromEntries(Object.entries(object).map(([key, value]) => [key === from ? to : key, value]))
}

function idsIn(schema: SchemaDef): Set<string> {
  const ids = new Set<string>()
  for (const group of ["collections", "singletons", "blocks"] as const)
    for (const type of Object.values(typesOf(schema, group))) {
      if (type.id) ids.add(type.id)
      for (const field of Object.values(type.fields as Fields)) if (field.id) ids.add(field.id)
    }
  return ids
}

/** The name, or the name with a number after it when `taken` (lower case names) has it. An empty name stays empty first. */
function freeName(name: string, taken: Set<string>): string {
  if (!taken.has(name.toLowerCase())) return name
  for (let number = 2; ; number++) {
    const suffix = String(number)
    const candidate = name.slice(0, MAX_NAME - suffix.length) + suffix
    if (!taken.has(candidate.toLowerCase())) return candidate
  }
}

function labelOf(label: string): { label?: string } {
  const trimmed = label.trim().slice(0, MAX_LABEL)
  return trimmed ? { label: trimmed } : {}
}

function defaultsFor(schema: SchemaDef, type: Field["type"]): Record<string, unknown> {
  if (type === "select") return { options: ["Option 1"] }
  if (type === "relation") return { to: Object.keys(schema.collections)[0] ?? "" }
  if (type === "blocks") return { allow: Object.keys(schema.blocks ?? {}) }
  return {}
}
