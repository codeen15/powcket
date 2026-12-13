import type { EntityDef } from "@powcket/schema"

/** The field that names an entry: the first required text, else the first text, else the first slug. */
export function titleField(entity: EntityDef): string | null {
  const fields = Object.entries(entity.fields)
  const text = fields.filter(([, field]) => field.type === "text")
  return (
    text.find(([, field]) => field.required)?.[0] ?? text[0]?.[0] ?? fields.find(([, field]) => field.type === "slug")?.[0] ?? null
  )
}

/** An entry's name, or null when it has none: no title field, or the text is empty or only spaces. */
export function titleOf(entity: EntityDef, entry: Record<string, unknown>): string | null {
  const name = titleField(entity)
  const value = name === null ? undefined : entry[name]
  return typeof value === "string" && value.trim() !== "" ? value.trim() : null
}
