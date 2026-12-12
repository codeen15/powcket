import type { ParsedField } from "./parse.ts"
import { slugify } from "./values.ts"

/**
 * Converts a stored value for a field whose settings changed. Values that don't fit are cleared, and
 * `lost` says so. Block items are not filtered here, because that takes both schemas.
 */
export function convertValue(from: ParsedField, to: ParsedField, value: unknown): { value: unknown; lost: boolean } {
  const isList = to.type === "blocks" || (to.type === "relation" && to.many === true)
  const cleared = isList ? [] : null
  if (!hasContent(value)) {
    // Empty text and lists stay as they are, except that a unique field could hold empty text only once.
    const isKept = from.type === to.type && from.type !== "relation" && !("unique" in to && to.unique)
    return { value: isKept ? value : cleared, lost: false }
  }

  if (from.type === "relation" && to.type === "relation") {
    if (from.targetId !== to.targetId) return { value: cleared, lost: true }
    const ids = from.many ? (value as string[]) : [value as string]
    return to.many ? { value: ids, lost: false } : { value: ids[0], lost: ids.length > 1 }
  }
  return fits(from, to, value) ? { value, lost: false } : { value: cleared, lost: true }
}

function fits(from: ParsedField, to: ParsedField, value: unknown): boolean {
  const isText = from.type === "text" || from.type === "slug" || from.type === "select"
  if (to.type === "select") return isText && to.options.includes(value as string)
  if (from.type === to.type) return true
  if (to.type === "slug") return isText && slugify(value as string) === value
  if (to.type === "text") return isText || from.type === "date"
  return from.type === "richtext" && to.type === "json"
}

/** True if removing this value would lose something. */
export function hasContent(value: unknown): boolean {
  return value !== null && value !== undefined && value !== "" && !(Array.isArray(value) && value.length === 0)
}
