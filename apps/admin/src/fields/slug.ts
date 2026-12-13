import type { SlugField } from "@powcket/schema"

export { slugify } from "@powcket/schema/validate"

/**
 * Whether a slug is still being written from the field it follows. It is while nobody has edited it and the entry
 * has never been published (a published address should not change by itself). With no source field there is
 * nothing to follow, and neither is there when that field does not hold text.
 */
export function followsSource(entry: Record<string, unknown>, field: SlugField, published: boolean, editedByHand: boolean): boolean {
  if (field.from === undefined || published || editedByHand) return false
  const source = entry[field.from]
  return source === undefined || source === null || typeof source === "string"
}
