import { basename } from "node:path"
import type { SchemaDef } from "@powcket/schema"
import { describeChange, fillMissingIds, sameSchema, SchemaError } from "@powcket/schema/validate"
import type { Kysely } from "kysely"
import type { Auth } from "./auth/auth.ts"
import type { Db } from "./db/open.ts"
import { ApiError } from "./errors.ts"
import { applySchema, checkSchema, MigrationError, STALE } from "./migrate/apply.ts"
import { isLocked, readLock, setLock, type LockState } from "./migrate/lock.ts"
import type { Loss, MigrationPlan } from "./migrate/plan.ts"
import { latestRevision } from "./migrate/revisions.ts"
import { parseSchemaFile, readSchemaText, saveSchemaFile } from "./schema-file/file.ts"
import { SchemaFileError } from "./schema-file/read.ts"

/** A migration plan as the admin shows it. */
export type PlanView = { changes: string[]; losses: Loss[]; blocked: Loss[]; warnings: string[] }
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

/** How the server reaches the schema file in dev. */
export type SchemaFileLink = {
  path: string
  /** Runs `work` between the watcher's own applies, never during one. */
  exclusive<T>(work: () => Promise<T>): Promise<T>
  /** The file text the running schema came from. */
  appliedText(): string
  /** File text the watcher has read but not applied (waiting for an answer, declined or not valid), or null. */
  pendingText(): string | null
  /** Tells the watcher the server wrote and applied this text, so it does nothing more. */
  wrote(text: string): void
}

/** Previews and saves changes to content types. Throws an ApiError describing any refusal. */
export type SchemaControl = {
  mode: "dev" | "production"
  state(): Promise<SchemaState>
  check(schema: SchemaDef, base: string | null): Promise<PlanView>
  save(input: SaveInput, userId: string): Promise<PlanView>
  setLocked(locked: boolean, userId: string): Promise<LockState>
}

/**
 * Without `file` this is production: changes need the lock to be off, and apply as `live` revisions.
 * `switchTo` serves a schema that was just applied.
 */
export function createSchemaControl(options: {
  db: Db
  auth: Auth
  current(): SchemaDef
  switchTo(schema: SchemaDef): void
  file?: SchemaFileLink
}): SchemaControl {
  const { db, auth, current, switchTo, file } = options
  const mode = file ? "dev" : "production"
  const newest = () => latestRevision(db.kysely, db.kind)

  return {
    mode,

    async state() {
      if (file) {
        const schema = current()
        const revision = await newest()
        // Between a hand edit's apply and `switchTo`, the newest revision is ahead of the schema being served. A change
        // based on it would pass the checks and undo the hand edit, so no revision is given: saving answers `stale`.
        const matches = revision !== null && sameSchema(revision.schema, schema)
        return { schema, revision: matches ? revision.id : null, mode, file: file.path, lock: null }
      }
      const revision = await newest()
      // The newest revision rather than `current()`, so the schema and the revision always belong together.
      return {
        schema: revision?.schema ?? current(),
        revision: revision?.id ?? null,
        mode,
        file: null,
        lock: await readLock(db, auth),
      }
    },

    async check(schema, base) {
      return refusing(async () => {
        const filled = fillMissingIds(schema).schema
        const plan = await checkSchema(db, filled, file ? "file" : "live")
        if (((await newest())?.id ?? null) !== base) throw new MigrationError("stale", STALE)
        return viewOf(plan)
      })
    },

    async save({ schema, base, allowDestructive, losses }) {
      const filled = fillMissingIds(schema).schema
      const apply = (source: "file" | "live", check?: (trx: Kysely<any>) => Promise<void>) =>
        refusing(() =>
          applySchema(db, filled, {
            source,
            base,
            allowDestructive,
            async beforeExecute(plan, trx) {
              await check?.(trx)
              if (lossesGrew(plan.losses, losses))
                throw new ApiError("losses_changed", "This would now delete more content than the summary showed.", [], {
                  plan: viewOf(plan),
                })
            },
          }),
        )

      if (file) {
        // Also checked before waiting, so a hand edit waiting for an answer in the terminal doesn't hold the request.
        await refuseIfFileChanged(file)
        return file.exclusive(async () => {
          await refuseIfFileChanged(file)
          // Applying first means a refused change never touches the file.
          const plan = await apply("file")
          switchTo(filled) // the database has the change now, whatever happens to the file
          file.wrote(await writeSchemaFile(file, filled))
          return viewOf(plan)
        })
      }

      if (await isLocked(db.kysely)) throw lockedError()
      // Again under the schema lock, which locking also takes, so no save lands after a lock.
      const plan = await apply("live", async (trx) => {
        if (await isLocked(trx)) throw lockedError()
      })
      switchTo(filled)
      return viewOf(plan)
    },

    async setLocked(locked, userId) {
      if (file) throw new ApiError("conflict", "There is no lock in development. The schema file is the record.")
      await setLock(db, locked, userId)
      return readLock(db, auth)
    },
  }
}

/** Refuses unless the file on disk is the one the running schema came from. */
async function refuseIfFileChanged(file: SchemaFileLink): Promise<void> {
  const text = await readSchemaText(file.path).catch(() => undefined)
  if (text === file.appliedText()) return
  // Reloading the admin doesn't help with edits the watcher has already seen and couldn't apply.
  if (text === file.pendingText())
    throw new ApiError(
      "file_changed",
      `${basename(file.path)} has changes that haven't been applied yet. Answer the question in the terminal or fix the file, then try again.`,
    )
  throw new ApiError("file_changed", "The schema file changed on disk. Reload to see the latest version.")
}

/** Writes an applied schema into the file, and returns the new text. */
async function writeSchemaFile(file: SchemaFileLink, schema: SchemaDef): Promise<string> {
  try {
    return (await saveSchemaFile(parseSchemaFile(file.path, file.appliedText()), schema)).text
  } catch (error) {
    // saveSchemaFile throws a SchemaFileError when the file changed or vanished since it was read.
    const reason = error instanceof SchemaFileError ? "It changed on disk at the same time." : `${(error as Error).message}.`
    throw new ApiError(
      "file_changed",
      `The database already has the change, but ${file.path} couldn't be written. ${reason} Add the change to the file, or the next save of the file undoes it.`,
    )
  }
}

const lockedError = () => new ApiError("locked", "The schema is locked. Unlock it to change content types here.")

/** Runs `work`, turning a schema that isn't valid or can't be applied into the API's answer. */
async function refusing<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work()
  } catch (error) {
    if (error instanceof SchemaError) throw new ApiError("invalid", "The schema isn't valid", error.issues)
    if (error instanceof MigrationError) {
      const code = error.reason === "unsupported" ? "conflict" : error.reason
      throw new ApiError(code, error.message, [], error.plan ? { plan: viewOf(error.plan) } : {})
    }
    throw error
  }
}

function viewOf({ changes, losses, blocked, warnings }: MigrationPlan): PlanView {
  return { changes: changes.map(describeChange), losses, blocked, warnings }
}

/** True if a place would lose content that the summary didn't show, or more entries than it showed. */
function lossesGrew(losses: Loss[], seen: Loss[]): boolean {
  const shown = new Map(seen.map((loss) => [loss.path, loss.entries]))
  return losses.some((loss) => loss.entries > (shown.get(loss.path) ?? 0))
}
