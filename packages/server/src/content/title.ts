import type { ParsedEntity } from "@powcket/schema/validate"

/**
 * What an entry is called: its first required text, else its first text, else its first slug. Null if that is empty.
 * The same as `titleOf` in the admin, apps/admin/src/schema/title.ts.
 */
export function entryTitle(entity: ParsedEntity, row: Record<string, unknown>): string | null {
  const fields = [...entity.fields.values()]
  const texts = fields.filter(({ type }) => type === "text")
  const field = texts.find(({ required }) => required) ?? texts[0] ?? fields.find(({ type }) => type === "slug")
  const value = field && row[field.name]
  return typeof value === "string" && value.trim() !== "" ? value.trim() : null
}
