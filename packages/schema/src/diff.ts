import { keepItems, sameMenu } from "./menu.ts"
import type { ParsedField, ParsedSchema } from "./parse.ts"
import { renamePreviewFields } from "./preview.ts"

export type Owner = { kind: "collection" | "singleton" | "block"; id: string; name: string }

/** One difference between two schemas. Things are matched by id, so a new name is a rename. */
export type Change =
  | { kind: "addOwner" | "dropOwner"; owner: Owner }
  | { kind: "renameOwner"; owner: Owner; from: string }
  | { kind: "addField" | "dropField"; owner: Owner; field: ParsedField }
  | { kind: "renameField"; owner: Owner; field: ParsedField; from: string }
  | { kind: "changeField"; owner: Owner; from: ParsedField; to: ParsedField }
  /** Without `field`, the order of the owner's fields. With it, the order of that select's options. */
  | { kind: "reorder"; owner: Owner; field?: ParsedField }
  | { kind: "relabel"; owner: Owner; field?: ParsedField; from: string | undefined; to: string | undefined }
  | { kind: "changeIcon"; owner: Owner; from: string | undefined; to: string | undefined }
  | { kind: "changePreview"; owner: Owner; from: string | undefined; to: string | undefined }
  /** The groups in the left menu: their names, icons, order or types. They belong to no owner. */
  | { kind: "changeMenu" }

type FullOwner = Owner & {
  label?: string | undefined
  icon?: string | undefined
  previewUrl?: string | undefined
  fields: Map<string, ParsedField>
}

/** Changes that only affect how the admin shows things, never the stored content. */
export const DISPLAY_CHANGES: ReadonlySet<Change["kind"]> = new Set(["reorder", "relabel", "changeIcon", "changePreview", "changeMenu"])

/** Lists what changed. */
export function diffSchemas(from: ParsedSchema, to: ParsedSchema): Change[] {
  const before = ownersById(from)
  const after = ownersById(to)
  const changes: Change[] = []
  for (const full of after.values()) {
    const { fields } = full
    const owner: Owner = { kind: full.kind, id: full.id, name: full.name }
    const old = before.get(owner.id)
    if (!old) {
      changes.push({ kind: "addOwner", owner })
      continue
    }
    if (old.name !== owner.name) changes.push({ kind: "renameOwner", owner, from: old.name })
    if (old.label !== full.label) changes.push({ kind: "relabel", owner, from: old.label, to: full.label })
    if (old.icon !== full.icon) changes.push({ kind: "changeIcon", owner, from: old.icon, to: full.icon })
    if (previewOf(old) !== previewOf(full)) changes.push({ kind: "changePreview", owner, from: old.previewUrl, to: full.previewUrl })
    const oldFields = new Map([...old.fields.values()].map((field) => [field.id, field]))
    for (const field of fields.values()) {
      const oldField = oldFields.get(field.id)
      oldFields.delete(field.id)
      if (!oldField) {
        changes.push({ kind: "addField", owner, field })
        continue
      }
      if (oldField.name !== field.name) changes.push({ kind: "renameField", owner, field, from: oldField.name })
      const oldSettings = settings(from, old, oldField)
      if (changedSettings(oldSettings, settings(to, full, field)).length > 0)
        changes.push({ kind: "changeField", owner, from: oldField, to: field })
      else if (oldField.type === "select" && field.type === "select" && !sameOrder(oldField.options, field.options))
        changes.push({ kind: "reorder", owner, field })
      if (oldField.label !== field.label)
        changes.push({ kind: "relabel", owner, field, from: oldField.label, to: field.label })
    }
    for (const field of oldFields.values()) changes.push({ kind: "dropField", owner, field })
    const [oldIds, newIds] = [old, full].map((side) => [...side.fields.values()].map((field) => field.id))
    const shared = (ids: string[], other: string[]) => ids.filter((id) => other.includes(id))
    if (!sameOrder(shared(oldIds!, newIds!), shared(newIds!, oldIds!))) changes.push({ kind: "reorder", owner })
  }
  for (const { kind, id, name } of before.values())
    if (!after.has(id)) changes.push({ kind: "dropOwner", owner: { kind, id, name } })
  // A deleted type leaves its group with it, which is no change of its own
  if (!sameMenu(keepItems(from.menu, (id) => after.has(id)), to.menu)) changes.push({ kind: "changeMenu" })
  return changes
}

/** Describes a change in one line, such as `Rename field "title" to "headline" in "posts"`. */
export function describeChange(change: Change): string {
  if (change.kind === "changeMenu") return "Change the menu groups"
  const { owner } = change
  switch (change.kind) {
    case "addOwner":
      return `Add ${owner.kind} "${owner.name}"`
    case "dropOwner":
      return `Delete ${owner.kind} "${owner.name}"`
    case "renameOwner":
      return `Rename ${owner.kind} "${change.from}" to "${owner.name}"`
    case "addField":
      return `Add field "${change.field.name}" to "${owner.name}"`
    case "dropField":
      return `Delete field "${change.field.name}" from "${owner.name}"`
    case "renameField":
      return `Rename field "${change.from}" to "${change.field.name}" in "${owner.name}"`
    case "changeField":
      return `Change field "${change.to.name}" in "${owner.name}": ${changedKeys(change.from, change.to).join(", ")}`
    case "reorder":
      return change.field
        ? `Reorder the options of "${change.field.name}" in "${owner.name}"`
        : `Reorder the fields of "${owner.name}"`
    case "relabel": {
      const thing = change.field ? `"${change.field.name}" in "${owner.name}"` : `"${owner.name}"`
      return change.to === undefined ? `Remove the label of ${thing}` : `Change the label of ${thing} to "${change.to}"`
    }
    case "changeIcon":
      return `Change the icon of "${owner.name}"`
    case "changePreview":
      return `Change the preview page of "${owner.name}"`
  }
}

function ownersById(schema: ParsedSchema): Map<string, FullOwner> {
  const blocks = [...schema.blocks.values()].map((block) => ({ ...block, kind: "block" as const }))
  return new Map([...schema.entities.values(), ...blocks].map((owner) => [owner.id, owner]))
}

/** The preview page with fields as ids, so that renaming one doesn't count as a change. */
function previewOf({ previewUrl, fields }: FullOwner): string | undefined {
  return previewUrl === undefined ? undefined : renamePreviewFields(previewUrl, (name) => fields.get(name)?.id ?? name)
}

/** A field's settings with references as ids, so that renaming a target doesn't count as a change. */
function settings(schema: ParsedSchema, owner: FullOwner, field: ParsedField): Record<string, unknown> {
  return {
    ...plainSettings(field),
    from: field.type === "slug" && field.from ? owner.fields.get(field.from)!.id : undefined,
    allow: field.type === "blocks" ? field.allow.map((name) => schema.blocks.get(name)!.id).toSorted() : undefined,
  }
}

function plainSettings(field: ParsedField): Record<string, unknown> {
  return {
    type: field.type,
    required: field.required ?? false,
    unique: "unique" in field && (field.unique ?? false),
    options: field.type === "select" ? field.options.toSorted() : undefined,
    to: field.type === "relation" ? field.targetId : undefined,
    many: field.type === "relation" ? (field.many ?? false) : undefined,
  }
}

function sameOrder(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((item, n) => item === b[n])
}

function changedSettings(from: Record<string, unknown>, to: Record<string, unknown>): string[] {
  return Object.keys(from).filter((key) => JSON.stringify(from[key]) !== JSON.stringify(to[key]))
}

/** For messages: a new type says enough, since its other settings always differ too. */
function changedKeys(from: ParsedField, to: ParsedField): string[] {
  if (from.type !== to.type) return ["type"]
  const keys = changedSettings(plainSettings(from), plainSettings(to))
  if (keys.length > 0) return keys
  return [to.type === "blocks" ? "allow" : "from"]
}
