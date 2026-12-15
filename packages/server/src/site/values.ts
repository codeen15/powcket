import type { DateFormat } from "./paths.ts"

const ENTITIES: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#x27;" }

/** For text and for attributes in quotes. */
export function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (character) => ENTITIES[character]!)
}

/** For a value in a style attribute, where it can't end the declaration or load anything. */
export function escapeCss(text: string): string {
  return text.replace(/[^\w #.,%+-]/g, (character) => `\\${character.codePointAt(0)!.toString(16)} `)
}

/** JSON that can be put in a <script> as it is: it can't end the script or start a comment. */
export function jsonForScript(value: unknown): string {
  return JSON.stringify(value).replace(/[<>&\u2028\u2029]/g, (character) => `\\u${character.charCodeAt(0).toString(16).padStart(4, "0")}`)
}

/** Attributes whose value is an address, so content in them has to be one that may be linked to. */
const ADDRESS_ATTRIBUTES: ReadonlySet<string> = new Set(["href", "src", "action", "formaction", "poster", "cite", "data"])
/** SVG elements that set another attribute, named in attributeName, to the values in these. */
const ANIMATIONS: ReadonlySet<string> = new Set(["set", "animate"])
const ANIMATION_VALUES: ReadonlySet<string> = new Set(["to", "from", "by", "values"])

const localName = (name: string) => name.slice(name.indexOf(":") + 1).trim().toLowerCase()

/**
 * Whether an attribute holds an address: by its name without a prefix, so SVG's xlink:href is one, or as the value
 * that an SVG animation gives an address attribute. An animation whose target comes from content counts as one too.
 */
export function isAddressAttribute(name: string, element: { tag: string; attributes: readonly { name: string; value: string }[] }): boolean {
  if (ADDRESS_ATTRIBUTES.has(localName(name))) return true
  if (!ANIMATIONS.has(element.tag.toLowerCase()) || !ANIMATION_VALUES.has(name.toLowerCase())) return false
  const target = element.attributes.find((attribute) => attribute.name.toLowerCase() === "attributename")?.value ?? ""
  return target.includes("{") || ADDRESS_ATTRIBUTES.has(localName(target))
}

const STYLES = { short: "short", medium: "medium", long: "long" } as const

/**
 * A date as people read it, in the website's language and timezone. A date without a time is the same day
 * everywhere. `iso` gives the value as it is stored, as `<time datetime>` needs it.
 */
export function formatDate(value: string, format: DateFormat, { language, timezone }: { language: string; timezone: string }): string {
  if (format === "iso") return value
  const dayOnly = /^\d{4}-\d{2}-\d{2}$/.test(value)
  const date = new Date(dayOnly ? `${value}T00:00:00Z` : value)
  if (Number.isNaN(date.getTime())) return ""
  const timeZone = dayOnly ? "UTC" : timezone
  const options: Intl.DateTimeFormatOptions = format === "year" ? { year: "numeric", timeZone } : { dateStyle: STYLES[format], timeZone }
  return new Intl.DateTimeFormat(language, options).format(date)
}
