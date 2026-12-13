import type { EntityDef } from "@powcket/schema"
import type { EntryQuery } from "../api/content.ts"
import { titleField } from "../schema/title.ts"

export const PAGE_SIZE = 25

export type StatusFilter = "unpublished" | "published" | "changed"

/** What the list keeps in its address. A select filter is `f.<field>`. */
export type ListParams = { q?: string; status?: StatusFilter; sort?: string; page?: number } & Record<`f.${string}`, string>

export type ListQuery = EntryQuery & { stage: "draft" }

const statuses: readonly string[] = ["unpublished", "published", "changed"]
const DEFAULT_SORT = { field: "updatedAt", dir: "desc" } as const
const systemSortable = ["updatedAt", "createdAt", "publishedAt", "id"]
const sortableTypes = ["text", "slug", "number", "select", "date", "boolean"]

/** Reads the address leniently: anything that is not a usable value is dropped, so a hand-edited address never breaks the page. */
export function parseListSearch(search: Record<string, unknown>): ListParams {
  const params: Record<string, unknown> = {}
  const text = (value: unknown) => (typeof value === "string" || typeof value === "number" ? String(value) : "")
  if (text(search.q).trim() !== "") params.q = text(search.q)
  if (typeof search.status === "string" && statuses.includes(search.status)) params.status = search.status
  if (text(search.sort) !== "") params.sort = text(search.sort)
  const page = Number(search.page)
  if (Number.isInteger(page) && page > 1) params.page = page
  for (const [key, value] of Object.entries(search)) {
    if (key.startsWith("f.") && key.length > 2 && text(value) !== "") params[key] = text(value)
  }
  return params as ListParams
}

/** The select fields, in schema order. The list shows and filters by the first two. */
export function selectFields(entity: EntityDef): { name: string; options: readonly string[] }[] {
  return Object.entries(entity.fields).flatMap(([name, field]) => (field.type === "select" ? [{ name, options: field.options }] : []))
}

/** The order the address asks for, or the default (newest change first) when it names nothing that can be sorted. */
export function sortOf(entity: EntityDef, sort: string | undefined): { field: string; dir: "asc" | "desc" } {
  if (!sort) return DEFAULT_SORT
  const dir = sort.startsWith("-") ? "desc" : "asc"
  const field = sort.replace(/^-/, "")
  const type = entity.fields[field]?.type
  const known = systemSortable.includes(field) || (type !== undefined && sortableTypes.includes(type))
  return known ? { field, dir } : DEFAULT_SORT
}

/** The API query for one page of the list. */
export function listQuery(entity: EntityDef, params: ListParams): ListQuery {
  const where: Record<string, unknown> = {}
  const title = titleField(entity)
  if (params.q && title !== null) where[title] = { contains: params.q }
  for (const [key, value] of Object.entries(params)) {
    if (!key.startsWith("f.") || typeof value !== "string") continue
    const name = key.slice(2)
    if (entity.fields[name]?.type === "select") where[name] = value
  }
  const { field, dir } = sortOf(entity, params.sort)
  const query: ListQuery = {
    stage: "draft",
    where,
    orderBy: { [field]: dir },
    limit: PAGE_SIZE,
    offset: ((params.page ?? 1) - 1) * PAGE_SIZE,
  }
  if (params.status) query.status = params.status
  return query
}

/** The same filters as the list, without paging, so the total agrees with what the list shows. */
export function countQuery(query: ListQuery): Pick<EntryQuery, "where" | "status"> {
  return query.status ? { where: query.where, status: query.status } : { where: query.where }
}
