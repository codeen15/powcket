import type { ParsedField, ParsedSchema } from "./parse.ts"

export type Owner = { kind: "collection" | "singleton" | "block"; id: string; name: string }

/** One difference between two schemas. Things are matched by id, so a new name is a rename. */
export type Change =
  | { kind: "addOwner" | "dropOwner"; owner: Owner }
  | { kind: "renameOwner"; owner: Owner; from: string }
  | { kind: "addField" | "dropField"; owner: Owner; field: ParsedField }
  | { kind: "renameField"; owner: Owner; field: ParsedField; from: string }
  | { kind: "changeField"; owner: Owner; from: ParsedField; to: ParsedField }

type FullOwner = Owner & { fields: Map<string, ParsedField> }

/** Lists what changed, leaving out settings that don't affect content: icons, preview addresses and order. */
export function diffSchemas(from: ParsedSchema, to: ParsedSchema): Change[] {
  const before = ownersById(from)
  const after = ownersById(to)
  const changes: Change[] = []
  for (const { fields, ...owner } of after.values()) {
    const old = before.get(owner.id)
    if (!old) {
      changes.push({ kind: "addOwner", owner })
      continue
    }
    if (old.name !== owner.name) changes.push({ kind: "renameOwner", owner, from: old.name })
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
      if (changedSettings(oldSettings, settings(to, { ...owner, fields }, field)).length > 0)
        changes.push({ kind: "changeField", owner, from: oldField, to: field })
    }
    for (const field of oldFields.values()) changes.push({ kind: "dropField", owner, field })
  }
  for (const { fields: _fields, ...owner } of before.values())
    if (!after.has(owner.id)) changes.push({ kind: "dropOwner", owner })
  return changes
}

/** Describes a change in one line, such as `Rename field "title" to "headline" in "posts"`. */
export function describeChange(change: Change): string {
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
  }
}

function ownersById(schema: ParsedSchema): Map<string, FullOwner> {
  const blocks = [...schema.blocks.values()].map((block) => ({ ...block, kind: "block" as const }))
  return new Map([...schema.entities.values(), ...blocks].map((owner) => [owner.id, owner]))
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
