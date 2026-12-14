import type { SchemaDef } from "@powcket/schema"

/**
 * What a person sees for a type or a field: the label it was given, or else its name in words. `publishedAt` becomes
 * "Published at", `seoTitle` "Seo title".
 */
export function labelOf(name: string, def?: { label?: string | undefined }): string {
  if (def?.label !== undefined) return def.label
  const words = name
    .replace(/[_-]+/g, " ")
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .trim()
    .toLowerCase()
  return words.charAt(0).toUpperCase() + words.slice(1)
}

/** The same inside a sentence, as in "Search by title". A label keeps its capitals, because it may be a name. */
export function labelInSentence(name: string, def?: { label?: string | undefined }): string {
  return def?.label ?? labelOf(name).toLowerCase()
}

/** The label of a collection or singleton, which never share a name. One the schema doesn't have gets its name in words. */
export function typeLabel(schema: SchemaDef, name: string): string {
  return labelOf(name, own(schema.collections, name) ?? own(schema.singletons, name))
}

function own<T>(types: Readonly<Record<string, T>> | undefined, name: string): T | undefined {
  return types && Object.hasOwn(types, name) ? types[name] : undefined
}
