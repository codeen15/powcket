import type { SchemaDef } from "@powcket/schema"
import type { Issue } from "@powcket/schema/validate"
import type { Context } from "hono"
import type { Db } from "../db/open.ts"
import { ApiError } from "../errors.ts"
import type { Loss } from "../migrate/plan.ts"
import { listRevisions } from "../migrate/revisions.ts"
import type { SaveInput, SchemaControl } from "../schema-control.ts"
import { bodyOf, type AddRoute, type Env } from "./access.ts"

export function addSchemaRoutes(route: AddRoute, db: Db, def: SchemaDef, control: SchemaControl): void {
  route("GET", "/api/schema", "read", (c) => c.json({ data: def }))
  route("GET", "/api/schema/revisions", "drafts", async (c) =>
    c.json({ data: await listRevisions(db.kysely, db.kind) }),
  )
  route("GET", "/api/schema/state", "schema", async (c) => c.json({ data: await control.state() }))
  route("POST", "/api/schema/check", "schema", async (c) => {
    const { schema, base } = readChange(await bodyOf(c))
    return c.json({ data: await control.check(schema, base) })
  })
  route("PUT", "/api/schema", "schema", async (c) =>
    c.json({ data: await control.save(readChange(await bodyOf(c), true), userOf(c)) }),
  )
  route("POST", "/api/schema/lock", "schema", async (c) => c.json({ data: await control.setLocked(true, userOf(c)) }))
  route("POST", "/api/schema/unlock", "schema", async (c) =>
    c.json({ data: await control.setLocked(false, userOf(c)) }),
  )
}

/** Only users have the `schema` permission. */
const userOf = (c: Context<Env>): string => c.get("access").id

/** Checks the shape of a change. The schema itself is checked when it is parsed. */
function readChange(input: unknown, isSave = false): SaveInput {
  const given = isObject(input) ? input : {}
  const issues: Issue[] = []
  if (!isObject(input)) issues.push({ path: "input", message: "must be an object" })
  else {
    if (!isObject(given.schema)) issues.push({ path: "schema", message: "must be an object" })
    if (given.base !== null && typeof given.base !== "string")
      issues.push({ path: "base", message: "must be the id of the revision the change was made from, or null" })
    if (isSave && given.allowDestructive !== undefined && typeof given.allowDestructive !== "boolean")
      issues.push({ path: "allowDestructive", message: "must be true or false" })
    if (isSave && given.losses !== undefined && !(Array.isArray(given.losses) && given.losses.every(isLoss)))
      issues.push({ path: "losses", message: "must be the losses from the summary" })
  }
  if (issues.length > 0)
    throw new ApiError("invalid", issues.map((issue) => `"${issue.path}" ${issue.message}`).join("; "), issues)
  return {
    schema: given.schema as SchemaDef,
    base: given.base as string | null,
    allowDestructive: given.allowDestructive === true,
    losses: (given.losses as Loss[] | undefined) ?? [],
  }
}

function isLoss(value: unknown): value is Loss {
  return isObject(value) && typeof value.path === "string" && Number.isInteger(value.entries)
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}
