import type { SchemaDef } from "@powcket/schema"
import { queryOptions } from "@tanstack/react-query"
import { api } from "./client.ts"

// These mirror what the server's schema routes send and take (packages/server/src/schema-control.ts). The admin
// never imports the server, so a change there needs the same change here.

/** Content that a change would lose: `entries` of them are affected. */
export type Loss = { path: string; message: string; entries: number }

/** What a schema change would do, as the summary shows it. */
export type PlanView = { changes: string[]; losses: Loss[]; blocked: Loss[]; warnings: string[] }

/** Whether content types can be changed in the admin in production, and who last locked or unlocked them. */
export type LockState = { locked: boolean; changedBy: { name: string } | null; changedAt: string | null }

export type SchemaState = {
  schema: SchemaDef
  /** The newest revision, which a change has to be based on. */
  revision: string | null
  mode: "dev" | "production"
  /** The schema file, in dev. */
  file: string | null
  /** Null in dev, where the schema file is the record. */
  lock: LockState | null
}

export type SaveInput = {
  schema: SchemaDef
  base: string | null
  allowDestructive: boolean
  /** The losses in the summary the owner confirmed. A save that would lose more is refused. */
  losses: Loss[]
}

export const getSchemaState = () => api<SchemaState>("GET", "/api/schema/state")

/** What the builder edits. Always asked again, because another owner may have changed it. */
export const schemaStateQuery = queryOptions({ queryKey: ["schema-state"], queryFn: getSchemaState, staleTime: 0 })

/** What saving `schema`, made from the schema at revision `base`, would do. Writes nothing. */
export const checkSchemaChange = (schema: SchemaDef, base: string | null) =>
  api<PlanView>("POST", "/api/schema/check", { schema, base })

export const saveSchemaChange = (input: SaveInput) => api<PlanView>("PUT", "/api/schema", input)

export const lockSchema = () => api<LockState>("POST", "/api/schema/lock")
export const unlockSchema = () => api<LockState>("POST", "/api/schema/unlock")
