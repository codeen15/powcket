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
  /** The revision the change was made from. When given, refuses with `stale` unless it is still the newest. */
  base?: string | null | undefined
  /**
   * Runs inside the transaction, after the schema lock, once the plan is known and just before anything
   * changes. Throw to stop. It can read with `trx`, which sees what other processes committed before.
   */
  beforeExecute?: ((plan: MigrationPlan, trx: Kysely<any>) => void | Promise<void>) | undefined
}

export const STALE = "The schema changed since this change was made. Reload to see the latest version."

/**
 * Why a schema can't be applied. Nothing has been changed when this is thrown.
 * - `unpulled`: the database has live edits that the file doesn't include.
 * - `destructive`: content would be deleted, which wasn't allowed.
 * - `blocked`: content has to be fixed first.
 * - `unsupported`: the database has a table that powcket didn't record creating.
 * - `stale`: the change was made from a revision that is no longer the newest.
 */
export class MigrationError extends Error {
  readonly reason: "unpulled" | "destructive" | "blocked" | "unsupported" | "stale"
  readonly plan: MigrationPlan | undefined

  constructor(reason: MigrationError["reason"], message: string, plan?: MigrationPlan) {
    super(message)
    this.name = "MigrationError"
    this.reason = reason
    this.plan = plan
  }
}

/** Shows what applying a schema would do, without changing anything. Throws if it couldn't even be tried. */
export async function checkSchema(db: Db, next: SchemaDef, source: Revision["source"] = "file"): Promise<MigrationPlan> {
  const to = parseSchema(next)
  return db.kysely.transaction().execute(async (trx) => {
    const revisions = await listRevisions(trx, db.kind)
    return (await inspect(trx, db.kind, revisions, next, to, { source })).plan
  })
}

/**
 * Changes the database to fit a schema and records it as a revision. Everything happens in one
 * transaction, one process at a time, so it either applies completely or changes nothing.
 */
export async function applySchema(db: Db, next: SchemaDef, options: ApplyOptions): Promise<MigrationPlan> {
  const to = parseSchema(next)
  return db.kysely.transaction().execute(async (trx) => {
    await lockSchema(trx, db.kind)
    return apply(trx, db.kind, await listRevisions(trx, db.kind), next, to, options)
  })
}

/**
 * Applies the schema file a server starts with. A plain restart, with the same file as the last deploy, starts
 * on the live edits made since then instead of refusing, and changes nothing. A file with changes of its own
 * is applied as usual, so it has to include the live edits first.
 */
export async function startSchema(
  db: Db,
  file: SchemaDef,
  { allowDestructive }: { allowDestructive?: boolean | undefined },
): Promise<{ plan: MigrationPlan; schema: SchemaDef; behindLive: boolean }> {
  const to = parseSchema(file)
  return db.kysely.transaction().execute(async (trx) => {
    await lockSchema(trx, db.kind)
    const revisions = await listRevisions(trx, db.kind)
    const newest = revisions.at(-1)
    const newestFile = revisions.findLast((revision) => revision.source === "file")
    if (newest?.source === "live" && newestFile && sameSchema(newestFile.schema, file)) {
      const { plan } = await inspect(trx, db.kind, revisions, newest.schema, parseSchema(newest.schema), {
        source: "live",
        lock: true,
      })
      return { plan, schema: newest.schema, behindLive: true }
    }
    const plan = await apply(trx, db.kind, revisions, file, to, { source: "file", allowDestructive })
    return { plan, schema: file, behindLive: false }
  })
}

/** Describes one affected place, such as `collections.posts.fields.title: will be deleted (3 entries)`. */
export function describeLoss({ path, message, entries }: Loss): string {
  return `${path}: ${message} ${countEntries(entries)}`
}

export function countEntries(entries: number): string {
  return `(${entries} ${entries === 1 ? "entry" : "entries"})`
}

/** Run in the transaction that holds the schema lock. */
async function apply(
  trx: Kysely<any>,
  kind: Db["kind"],
  revisions: Revision[],
  next: SchemaDef,
  to: ParsedSchema,
  options: ApplyOptions,
): Promise<MigrationPlan> {
  if (options.base !== undefined && (revisions.at(-1)?.id ?? null) !== options.base)
    throw new MigrationError("stale", STALE)
  const { from, plan, isCurrent } = await inspect(trx, kind, revisions, next, to, { source: options.source, lock: true })
  if (isCurrent) {
    // Every deployed file is recorded, even one that changes nothing, so a restart can tell it from a new deploy.
    const newestFile = revisions.findLast((revision) => revision.source === "file")
    if (options.source === "file" && !(newestFile && sameSchema(newestFile.schema, next)))
      await addRevision(trx, "file", next)
    return plan
  }
  if (plan.blocked.length > 0)
    throw new MigrationError("blocked", withList("Some content has to be fixed first:", plan.blocked), plan)
  if (plan.losses.length > 0 && !options.allowDestructive)
    throw new MigrationError("destructive", withList("This would delete content:", plan.losses), plan)
  await options.beforeExecute?.(plan, trx)
  await executeMigration(trx, kind, from, to)
  await addRevision(trx, options.source, next)
  return plan
}

async function inspect(
  trx: Kysely<any>,
  kind: Db["kind"],
  revisions: Revision[],
  next: SchemaDef,
  to: ParsedSchema,
  { source, lock = false }: { source: Revision["source"]; lock?: boolean },
): Promise<{ from: ParsedSchema; plan: MigrationPlan; isCurrent: boolean }> {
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
