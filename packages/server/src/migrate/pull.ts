import type { SchemaDef } from "@powcket/schema"
import { diffSchemas, mergeSchemas, parseSchema, type Change, type Conflict } from "@powcket/schema/validate"
import type { Db } from "../db/open.ts"
import { listRevisions, type Revision } from "./revisions.ts"

export type PullResult = {
  /** The local schema with the live edits added. Only usable when there are no conflicts. */
  schema: SchemaDef
  conflicts: Conflict[]
  /** What differs from the local schema. */
  changes: Change[]
}

/** Merges live edits from a database into a schema file's schema. See `mergeRevisions`. */
export async function pullSchema(db: Db, local: SchemaDef, prefer?: "live" | "local"): Promise<PullResult | null> {
  return mergeRevisions(await listRevisions(db.kysely, db.kind), local, prefer)
}

/**
 * Merges live edits that a schema file doesn't include yet into it. Returns null if there are none.
 * Throws a SchemaError if both sides are fine on their own but not together.
 */
export function mergeRevisions(
  revisions: Revision[],
  local: SchemaDef,
  prefer?: "live" | "local",
): PullResult | null {
  const pulled = revisions.findIndex((revision) => revision.id === local.pulledRevision)
  const firstNew = revisions.findIndex((revision, n) => n > pulled && revision.source === "live")
  if (firstNew === -1) return null

  const base = revisions[firstNew - 1]?.schema ?? { collections: {} }
  // The newest revision may be a teammate's deploy, which includes the live edits made before it.
  const { schema, conflicts } = mergeSchemas({ base, live: revisions.at(-1)!.schema, local, prefer })
  if (conflicts.length > 0) return { schema, conflicts, changes: [] }

  const newestLive = revisions.findLast((revision) => revision.source === "live")!
  const { pulledRevision: _older, ...merged } = schema
  const result: SchemaDef = { pulledRevision: newestLive.id, ...merged }
  return { schema: result, conflicts, changes: diffSchemas(parseSchema(local), parseSchema(result)) }
}
