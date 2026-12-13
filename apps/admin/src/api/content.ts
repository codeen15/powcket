import type { SchemaDef } from "@powcket/schema"
import { api, type RequestOptions } from "./client.ts"

export type Role = "owner" | "editor"
export type User = { id: string; email: string; name: string; role: Role; createdAt: string }
export type AuthState = { needsSetup: boolean; user: User | null }

export const getAuth = () => api<AuthState>("GET", "/api/auth")
export const login = (email: string, password: string) => api<User>("POST", "/api/auth/login", { email, password })
export const join = (input: { code: string; email: string; name: string; password: string }) =>
  api<User>("POST", "/api/auth/join", input)
export const logout = () => api<null>("POST", "/api/auth/logout")

export const getSchema = () => api<SchemaDef>("GET", "/api/schema")

/** What a draft entry carries besides its fields. */
export type Entry = {
  id: string
  version: number
  publishedVersion: number | null
  updatedBy: { kind: string; name: string } | null
  createdAt: string
  updatedAt: string
  publishedAt: string | null
  [field: string]: unknown
}

/** A query as the server takes it. The stage is always the draft, so it is not part of this. */
export type EntryQuery = {
  where?: Record<string, unknown>
  orderBy?: unknown
  include?: unknown
  limit?: number
  offset?: number
  status?: "unpublished" | "published" | "changed"
}

export type Target = { kind: "collection"; name: string; id: string } | { kind: "singleton"; name: string }

const enc = encodeURIComponent
const draft = (query: EntryQuery = {}) => ({ stage: "draft", ...query })
const base = (target: Target) =>
  target.kind === "collection" ? `/api/content/${enc(target.name)}/${enc(target.id)}` : `/api/singletons/${enc(target.name)}`

// Queries are posted, so a long filter never makes the address too long.
export const findEntries = (collection: string, query?: EntryQuery) =>
  api<Entry[]>("POST", `/api/content/${enc(collection)}/query`, draft(query))
export const countEntries = (collection: string, query?: Pick<EntryQuery, "where" | "status">) =>
  api<number>("POST", `/api/content/${enc(collection)}/query/count`, draft(query))
export async function getEntry(collection: string, id: string): Promise<Entry | null> {
  return (await findEntries(collection, { where: { id }, limit: 1 }))[0] ?? null
}
export const getSingleton = (name: string) =>
  api<Entry | null>("GET", `/api/singletons/${enc(name)}?q=${enc(JSON.stringify(draft()))}`)

export const createEntry = (collection: string, values: Record<string, unknown>, options?: RequestOptions) =>
  api<Entry>("POST", `/api/content/${enc(collection)}`, values, options)
export const saveEntry = (target: Target, values: Record<string, unknown>, version: number, options?: RequestOptions) =>
  api<Entry>("PATCH", base(target), { ...values, version }, options)
export const publishEntry = (target: Target, version?: number) =>
  api<Entry>("POST", `${base(target)}/publish`, version === undefined ? {} : { version })
export const unpublishEntry = (target: Target) => api<Entry>("POST", `${base(target)}/unpublish`)
export const deleteEntry = (collection: string, id: string) =>
  api<null>("DELETE", `/api/content/${enc(collection)}/${enc(id)}`)
