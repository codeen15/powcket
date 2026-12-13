import type { SchemaDef } from "@powcket/schema"
import { parseSchema, sameSchema, type ParsedSchema } from "@powcket/schema/validate"
import type { Kysely } from "kysely"
import type { Db } from "../db/open.ts"
import { tableExists } from "../db/tables.ts"
import { executeMigration } from "./execute.ts"
import { planMigration, type Loss, type MigrationPlan } from "./plan.ts"
import { addRevision, listRevisions, lockContent, lockSchema, type Revision } from "./revisions.ts"
import { upgradeTables } from "./upgrade.ts"

export type ApplyOptions = {
  source: Revision["source"]
  /** Deletes content the new schema has no place for, instead of refusing. */
  allowDestructive?: boolean | undefined
}

/**
 * Why a schema can't be applied. Nothing has been changed when this is thrown.
 * - `unpulled`: the database has live edits that the file doesn't include.
 * - `destructive`: content would be deleted, which wasn't allowed.
 * - `blocked`: content has to be fixed first.
 * - `unsupported`: the database has a table that powcket didn't record creating.
 */
export class MigrationError extends Error {
  readonly reason: "unpulled" | "destructive" | "blocked" | "unsupported"
  readonly plan: MigrationPlan | undefined

  constructor(reason: MigrationError["reason"], message: string, plan?: MigrationPlan) {
    super(message)
    this.name = "MigrationError"
    this.reason = reason
    this.plan = plan
  }
}

/** Shows what applying a schema file would do, without changing anything. Throws if it couldn't even be tried. */
export async function checkSchema(db: Db, next: SchemaDef): Promise<MigrationPlan> {
  const to = parseSchema(next)
  return db.kysely.transaction().execute(async (trx) => (await inspect(trx, db.kind, next, to, { source: "file" })).plan)
}

/**
 * Changes the database to fit a schema and records it as a revision. Everything happens in one
 * transaction, one process at a time, so it either applies completely or changes nothing.
 */
export async function applySchema(db: Db, next: SchemaDef, options: ApplyOptions): Promise<MigrationPlan> {
  const to = parseSchema(next)
  return db.kysely.transaction().execute(async (trx) => {
    await lockSchema(trx, db.kind)
    const { from, plan, isCurrent } = await inspect(trx, db.kind, next, to, { source: options.source, lock: true })
    if (isCurrent) return plan
    if (plan.blocked.length > 0)
      throw new MigrationError("blocked", withList("Some content has to be fixed first:", plan.blocked), plan)
    if (plan.losses.length > 0 && !options.allowDestructive)
      throw new MigrationError("destructive", withList("This would delete content:", plan.losses), plan)
    await executeMigration(trx, db.kind, from, to)
    await addRevision(trx, options.source, next)
    return plan
  })
}

/** Describes one affected place, such as `collections.posts.fields.title: will be deleted (3 entries)`. */
export function describeLoss({ path, message, entries }: Loss): string {
  return `${path}: ${message} ${countEntries(entries)}`
}

export function countEntries(entries: number): string {
  return `(${entries} ${entries === 1 ? "entry" : "entries"})`
}

async function inspect(
  trx: Kysely<any>,
  kind: Db["kind"],
  next: SchemaDef,
  to: ParsedSchema,
  { source, lock = false }: { source: Revision["source"]; lock?: boolean },
): Promise<{ from: ParsedSchema; plan: MigrationPlan; isCurrent: boolean }> {
  const revisions = await listRevisions(trx, kind)
  const current = revisions.at(-1)
  const from = parseSchema(current?.schema ?? { collections: {} })
  // Applying holds the schema lock, so it also brings tables made by older versions up to date, even when nothing else changes.
  if (lock) await upgradeTables(trx, kind, current ? from : null)
  if (current && sameSchema(current.schema, next))
    return { from, plan: { changes: [], losses: [], blocked: [], warnings: [] }, isCurrent: true }

  const newestLive = revisions.findLast((revision) => revision.source === "live")
  if (source === "file" && newestLive && next.pulledRevision !== newestLive.id)
    throw new MigrationError("unpulled", "This database has schema edits that the schema file doesn't include.")

  const known = new Set([...from.entities.keys()].map((name) => name.toLowerCase()))
  for (const name of to.entities.keys())
    if (!known.has(name.toLowerCase()) && (await tableExists(trx, kind, name)))
      throw new MigrationError(
        "unsupported",
        `This database already has a table named "${name}" that powcket has no record of. Use another database.`,
      )
  if (lock) await lockContent(trx, kind, from)
  return { from, plan: await planMigration(trx, from, to), isCurrent: false }
}

function withList(title: string, losses: Loss[]): string {
  return [title, ...losses.map((loss) => `  ${describeLoss(loss)}`)].join("\n")
}
