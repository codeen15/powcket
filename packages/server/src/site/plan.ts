import type { Path, Part } from "./paths.ts"
import type { Place } from "./problems.ts"
import type { SiteConfig } from "./read.ts"
import type { Include, ValueType } from "./types.ts"

/** JSON in which text can hold paths, as in pw-where and linked data. */
export type JsonTemplate = string | number | boolean | null | Part[] | JsonTemplate[] | { [key: string]: JsonTemplate }
export type ListQuery = {
  collection: string
  where: JsonTemplate | undefined
  orderBy: Record<string, "asc" | "desc"> | undefined
  limit: number | undefined
  offset: number
  include: Include
}
/** "Has a value", or with `equals`, "is this". */
export type Test = { names: string[]; equals: string | undefined; not: boolean }
/** An attribute without parts is a name alone, such as disabled. */
export type TemplateAttribute = { name: string; parts: Part[]; as: "text" | "address" | "css" | "file"; place: Place }
/** What is passed to a component for one of the things it takes. */
export type ComponentValue = { path: string[] } | { text: Part[] } | boolean
export type Template =
  | { kind: "text"; parts: Part[] }
  | { kind: "raw"; text: string }
  | { kind: "richtext"; names: string[] }
  | { kind: "element"; tag: string; attributes: TemplateAttribute[]; children: Template[]; place: Place }
  /** An <img> whose src is a file from content. Without the file, there is no image. `attributes` include src. */
  | { kind: "image"; names: string[]; attributes: TemplateAttribute[]; place: Place }
  | { kind: "each"; name: string; list: ListQuery | string[]; body: Template[] }
  | { kind: "if"; tests: Test[]; body: Template[] }
  | { kind: "component"; name: string; values: Record<string, ComponentValue>; className: Part[] | undefined; slot: Template[]; place: Place }
  | { kind: "blocks"; names: string[] }
  | { kind: "slot"; fallback: Template[] }
  | {
      kind: "script"
      attributes: TemplateAttribute[]
      body: string | { json: ListQuery | string[] } | { linkedData: JsonTemplate }
      place: Place
    }
export type ComponentPlan = {
  file: string
  takes: Record<string, ValueType>
  body: Template[]
  head: Template[]
  /** What has to be included of each thing it takes. */
  needs: Record<string, Include>
  /** Its one outer element, which a class is added to, or null if it has more or none. */
  outer: string | null
}
export type PagePlan = {
  file: string
  /** Such as "/news/[slug]". */
  address: string
  place: Place
  /** For a page per entry: the name it uses, the field in the address, and which entries. */
  each: { name: string; field: string; query: ListQuery } | undefined
  layout: Template[] | undefined
  body: Template[]
  /** The layout's, then the page's. */
  head: Template[]
  title: Part[]
  description: Part[]
  /** A path to a file, or text such as the name of a file in public. */
  image: Part[]
  date: Part[]
  redirectFrom: Part[]
  type: "website" | "article"
  noindex: boolean
}
export type SitePlan = {
  config: SiteConfig
  styles: string | undefined
  pages: PagePlan[]
  components: Map<string, ComponentPlan>
  /** By block type. Each takes `block`. */
  blocks: Map<string, ComponentPlan>
  /** Each singleton that is used, with what any page needs of it. */
  singletons: Map<string, Include>
}

export const isPath = (part: Part): part is Path => typeof part !== "string"
