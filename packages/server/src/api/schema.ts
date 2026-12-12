import type { SchemaDef } from "@powcket/schema"
import type { Db } from "../db/open.ts"
import { listRevisions } from "../migrate/revisions.ts"
import type { AddRoute } from "./access.ts"

export function addSchemaRoutes(route: AddRoute, db: Db, def: SchemaDef): void {
  route("GET", "/api/schema", "read", (c) => c.json({ data: def }))
  route("GET", "/api/schema/revisions", "drafts", async (c) =>
    c.json({ data: await listRevisions(db.kysely, db.kind) }),
  )
}
