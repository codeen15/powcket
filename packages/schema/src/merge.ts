import type { BlockDef, EntityDef, Field, MenuGroup, SchemaDef } from "./define.ts"
import { menuById, sameMenu } from "./menu.ts"
import { SchemaError, type Issue } from "./parse.ts"
import { renamePreviewFields } from "./preview.ts"

/** Two different edits of the same thing. `undefined` means that side deleted it. */
export type Conflict = { path: string; live: unknown; local: unknown }
export type MergeInput = { base: SchemaDef; live: SchemaDef; local: SchemaDef; prefer?: "live" | "local" | undefined }

const GROUPS = ["collections", "singletons", "blocks"] as const
type Group = (typeof GROUPS)[number]
type Settings = Record<string, unknown>
/** A field or owner with its name as a setting, and with references held as ids. */
type Item = { name: string; settings: Settings; original: Settings }
type Owner = Item & { group: Group; fields: Map<string, Item> }
type Side = Map<string, Owner>

/**
 * Combines the edits made on two sides since `base`. Everything is matched by id. Where both sides
 * changed the same thing differently, `prefer` decides, or it is reported as a conflict. All schemas
 * must be valid and have ids. Throws a SchemaError if two things end up with the same name.
 */
export function mergeSchemas(input: MergeInput): { schema: SchemaDef; conflicts: Conflict[] } {
  const base = readSide(input.base)
  const live = readSide(input.live)
  const local = readSide(input.local)
  const conflicts: Conflict[] = []

  const choose = <T>(path: string, show: (side: T) => unknown, liveSide: T, localSide: T): T => {
    if (!input.prefer) conflicts.push({ path, live: show(liveSide), local: show(localSide) })
    return input.prefer === "live" ? liveSide : localSide
  }
  const mergeItem = <T extends Item>(path: string, old: T | undefined, a: T | undefined, b: T | undefined) => {
    if (sameItem(a, b) || sameItem(old, a)) return b
    if (sameItem(old, b)) return a
    return choose(path, (item) => item && { name: item.name, ...item.original }, a, b)
  }

  const merged: Side = new Map()
  for (const id of new Set([...local.keys(), ...live.keys()])) {
    const [old, a, b] = [base.get(id), live.get(id), local.get(id)]
    const { group, name } = (b ?? a)!
    const path = `${group}.${name}`
    if (!a || !b) {
      const present = (a ?? b)!
      if (!old) merged.set(id, present)
      else if (!sameOwner(old, present)) {
        const kept = choose(path, (owner) => owner && { name: owner.name, ...owner.original }, a, b)
        if (kept) merged.set(id, kept)
      }
      continue
    }
    const item = mergeItem(path, old, a, b)!
    const fields = new Map<string, Item>()
    for (const fieldId of fieldOrder(old, a, b, (show) => choose(`${path}.fields`, show, a, b))) {
      const sides = [old?.fields.get(fieldId), a.fields.get(fieldId), b.fields.get(fieldId)] as const
      const field = mergeItem(`${path}.fields.${(sides[2] ?? sides[1])!.name}`, ...sides)
      if (field) fields.set(fieldId, field)
    }
    merged.set(id, { ...item, group, fields })
  }

  const menu = mergeMenu(input, (id) => merged.has(id), () => choose("menu", (schema) => schema.menu, input.live, input.local))
  const order = [local, live, base]
  return { schema: conflicts.length > 0 ? input.local : writeSchema(merged, order, input.local, menu), conflicts }
}

/**
 * The menu groups, with items as ids. They merge as one piece: the side that changed them since base has them, and
 * `choose` settles two different changes. Types the merge removed leave them, whichever side that was.
 */
function mergeMenu({ base, live, local }: MergeInput, has: (id: string) => boolean, choose: () => SchemaDef): MenuGroup[] {
  const [old, a, b] = [menuById(base, has), menuById(live, has), menuById(local, has)]
  if (sameMenu(a, b) || sameMenu(old, a)) return b
  if (sameMenu(old, b)) return a
  return menuById(choose(), has)
}

/**
 * The order of a merged owner's fields: the order of whichever side reordered the fields it shares with
 * base, followed by the fields only the other side has. `choose` settles two different reorders.
 */
function fieldOrder(old: Owner | undefined, live: Owner, local: Owner, choose: (show: (side: Owner) => string[]) => Owner) {
  const ids = (side: Owner, other: Owner) => [...side.fields.keys()].filter((id) => other.fields.has(id))
  const reordered = (side: Owner) => old !== undefined && !sameOrder(ids(side, old), ids(old, side))
  let first = local
  if (reordered(live) && !reordered(local)) first = live
  else if (reordered(live) && !sameOrder(ids(live, local), ids(local, live)))
    first = choose((side) => [...side.fields.values()].map((field) => field.name))
  const second = first === local ? live : local
  return new Set([...first.fields.keys(), ...second.fields.keys()])
}

function sameOrder(a: string[], b: string[]): boolean {
  return a.length === b.length && a.every((item, n) => item === b[n])
}

/**
 * True if two schemas mean the same. Ignores key order, unset options and the `pulledRevision` marker,
 * but not the order of fields or of the menu.
 */
export function sameSchema(a: SchemaDef, b: SchemaDef): boolean {
  const text = (schema: SchemaDef) => canonical([...GROUPS.map((group) => ordered(schema[group] ?? {})), schema.menu ?? []])
  return text(a) === text(b)
}

/** Owners with their fields as a list of name and settings, so that comparing them notices field order. */
function ordered(owners: Readonly<Record<string, EntityDef | BlockDef>>): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(owners).map(([name, owner]) => [name, { ...owner, fields: Object.entries(owner.fields) }]),
  )
}

function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join()}]`
  if (typeof value !== "object" || value === null) return JSON.stringify(value)
  const entries = Object.entries(value).filter(([, item]) => item !== undefined && item !== false)
  const sorted = entries.toSorted(([a], [b]) => (a < b ? -1 : 1))
  return `{${sorted.map(([key, item]) => `${JSON.stringify(key)}:${canonical(item)}`).join()}}`
}

function sameItem(a: Item | undefined, b: Item | undefined): boolean {
  if (!a || !b) return a === b
  return a.name === b.name && canonical(a.settings) === canonical(b.settings)
}

function sameOwner(a: Owner, b: Owner): boolean {
  const sameFields = [...a.fields].every(([id, field]) => sameItem(field, b.fields.get(id)))
  return sameItem(a, b) && sameOrder([...a.fields.keys()], [...b.fields.keys()]) && sameFields
}

function readSide(schema: SchemaDef): Side {
  const idIn = (names: Readonly<Record<string, { id?: string }>> | undefined, name: string) => names?.[name]?.id ?? name
  const owners: Side = new Map()
  for (const group of GROUPS)
    for (const [name, { fields, ...original }] of Object.entries<EntityDef | BlockDef>(schema[group] ?? {})) {
      const items = Object.entries<Field>(fields).map(([fieldName, field]): [string, Item] => {
        const settings: Settings = { ...field }
        if (field.type === "relation") settings.to = idIn(schema.collections, field.to)
        if (field.type === "blocks") settings.allow = field.allow.map((block) => idIn(schema.blocks, block))
        if (field.type === "slug" && field.from) settings.from = idIn(fields, field.from)
        return [field.id!, { name: fieldName, settings, original: { ...field } }]
      })
      const settings: Settings = { ...original }
      if ("previewUrl" in original && original.previewUrl !== undefined)
        settings.previewUrl = renamePreviewFields(original.previewUrl, (field) => idIn(fields, field))
      owners.set(original.id!, { group, name, settings, original, fields: new Map(items) })
    }
  return owners
}

/** `sides` supplies names for references to things the merge removed, so the error can name them. */
function writeSchema(merged: Side, sides: Side[], local: SchemaDef, menu: MenuGroup[]): SchemaDef {
  const issues: Issue[] = []
  const add = (target: Record<string, unknown>, name: string, value: unknown, path: string) => {
    if (Object.hasOwn(target, name)) issues.push({ path: `${path}.${name}`, message: "was added on both sides. Rename one" })
    target[name] = value
  }
  const ownerName = (id: unknown) => [merged, ...sides].map((side) => side.get(id as string)?.name).find(Boolean) ?? id

  const schema: Record<string, any> = {}
  if (local.pulledRevision !== undefined) schema.pulledRevision = local.pulledRevision
  schema.collections = {}
  if (local.singletons) schema.singletons = {}
  if (local.blocks) schema.blocks = {}
  for (const [ownerId, owner] of merged) {
    const fields: Record<string, unknown> = {}
    const fieldName = (id: unknown) =>
      [owner, ...sides.map((side) => side.get(ownerId))].map((o) => o?.fields.get(id as string)?.name).find(Boolean) ?? id
    for (const field of owner.fields.values()) {
      const settings: Settings = { ...field.settings }
      if (settings.type === "relation") settings.to = ownerName(settings.to)
      if (settings.type === "blocks") settings.allow = (settings.allow as string[]).map(ownerName)
      if (settings.type === "slug" && settings.from) settings.from = fieldName(settings.from)
      add(fields, field.name, settings, `${owner.group}.${owner.name}.fields`)
    }
    const settings: Settings = { ...owner.settings }
    if (typeof settings.previewUrl === "string") settings.previewUrl = renamePreviewFields(settings.previewUrl, (id) => String(fieldName(id)))
    add((schema[owner.group] ??= {}), owner.name, { ...settings, fields }, owner.group)
  }
  if (menu.length > 0) schema.menu = menu.map((group) => ({ ...group, items: group.items.map(ownerName) }))
  if (issues.length > 0) throw new SchemaError(issues)
  return schema as SchemaDef
}
