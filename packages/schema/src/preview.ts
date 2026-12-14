import type { Field, SchemaDef } from "./define.ts"

/** Fields whose value fits in an address. */
export const PREVIEW_FIELD_TYPES: readonly Field["type"][] = ["text", "slug", "select", "number", "date"]

// Ids of fields have an underscore. Names never do.
const PLACE = /\{(\w+)\}/g
/** Browsers also accept others, such as "a;b" and "*", which mean something else in a security policy. */
const PLAIN_HOST = /^([a-z0-9._-]+|\[[0-9a-f:.]+\])$/
const START = "must start with / or be a complete address with https://"

/** The names between braces in an address such as "/news/{slug}", each once. */
export function previewFields(previewUrl: string): string[] {
  return [...new Set([...previewUrl.matchAll(PLACE)].map((match) => match[1]!))]
}

/** The address with other names between the braces. */
export function renamePreviewFields(previewUrl: string, rename: (name: string) => string): string {
  return previewUrl.replace(PLACE, (_, name: string) => `{${rename(name)}}`)
}

/** What is wrong with the address of a type's pages, or null. */
export function previewProblem(previewUrl: string, fields: Readonly<Record<string, { type: Field["type"] }>>): string | null {
  const domain = /^https?:\/\/([^/?#\\]*)/i.exec(previewUrl)?.[1]
  if (domain !== undefined) {
    if (/[{}]/.test(domain)) return "can only have fields after the domain"
    const url = URL.canParse(previewUrl) ? new URL(previewUrl) : undefined
    if (!url || !isWebAddress(url) || url.username !== "" || url.password !== "") return START
  } else if (!isPath(previewUrl)) return START

  if (/[{}]/.test(previewUrl.replace(PLACE, ""))) return "has a { or } that isn't around a field name"
  for (const name of previewFields(previewUrl)) {
    if (name === "id") continue
    const field = Object.hasOwn(fields, name) ? fields[name]! : undefined
    if (!field) return `has no field "${name}"`
    if (!PREVIEW_FIELD_TYPES.includes(field.type))
      return `can't use "${name}": only text, slug, select, number and date fields fit in an address`
  }
  return null
}

/**
 * A schema that was stored by an older version, which accepted any text as the address of a type's pages, without the
 * ones that can't be used. Otherwise it would be refused, and nobody could correct it.
 */
export function withoutWrongPreviews(schema: SchemaDef): SchemaDef {
  const usable = (group: SchemaDef["collections"]) =>
    Object.fromEntries(
      Object.entries(group).map(([name, entity]) => {
        const { previewUrl, ...others } = entity
        return [name, previewUrl !== undefined && previewProblem(previewUrl, entity.fields) !== null ? others : entity]
      }),
    )
  return { ...schema, collections: usable(schema.collections), ...(schema.singletons && { singletons: usable(schema.singletons) }) }
}

/** The address with the values filled in, or the fields that have none. */
export function fillPreviewUrl(previewUrl: string, entry: Record<string, unknown>): { address: string } | { missing: string[] } {
  const missing = previewFields(previewUrl).filter((name) => textOf(entry[name]) === null)
  if (missing.length > 0) return { missing }
  return { address: previewUrl.replace(PLACE, (_, name: string) => encodeURIComponent(textOf(entry[name])!)) }
}

/** An address that a browser may trust: https, or http on this computer. */
export function isWebAddress(url: URL): boolean {
  if (!PLAIN_HOST.test(url.hostname)) return false
  return url.protocol === "https:" || (url.protocol === "http:" && isThisComputer(url.hostname))
}

export const isThisComputer = (hostname: string): boolean => /^(localhost|127\.0\.0\.1|\[::1\])$/.test(hostname)

/** Browsers read some paths, such as "//a.example" and "/\a.example", as another website. */
function isPath(text: string): boolean {
  const site = "https://website.invalid"
  return text.startsWith("/") && URL.canParse(text, site) && new URL(text, site).origin === site
}

function textOf(value: unknown): string | null {
  const text = typeof value === "number" ? String(value) : typeof value === "string" ? value.toWellFormed() : ""
  // Browsers leave out "." and go up for "..", also when they are encoded.
  return text === "" || text === "." || text === ".." ? null : text
}
