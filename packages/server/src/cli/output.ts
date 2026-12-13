import { describeChange, SchemaError } from "@powcket/schema/validate"
import { countEntries, describeLoss, MigrationError } from "../migrate/apply.ts"
import type { MigrationPlan } from "../migrate/plan.ts"
import { loadSchemaFile, type SchemaFile } from "../schema-file/file.ts"
import { SchemaFileError } from "../schema-file/read.ts"

/** An expected problem. Its message is all there is to say. */
export class CliError extends Error {}

/** A command that was called wrongly. */
export class UsageError extends Error {}

/** The address where someone creates their account with a setup code or an invite. */
export function joinLink(base: string, code: string): string {
  return `${base}/admin/join?code=${encodeURIComponent(code)}`
}

/** Lists what a plan does, or did if it has been `applied`. */
export function formatPlan({ changes, losses, blocked, warnings }: MigrationPlan, applied = false): string {
  const section = (title: string, lines: string[]) =>
    lines.length > 0 ? [`${title}\n${lines.map((line) => `  ${line}`).join("\n")}`] : []
  return [
    ...(changes.length > 0 ? section("Changes", changes.map(describeChange)) : ["No changes to the database."]),
    ...(applied
      ? section("Deleted content", losses.map((loss) => `${loss.path} ${countEntries(loss.entries)}`))
      : section("Content that would be deleted", losses.map(describeLoss))),
    ...section("Content that has to be fixed first", blocked.map(describeLoss)),
    ...section("Warnings", warnings),
  ].join("\n\n")
}

/** Loads the schema file for commands that never change ids. */
export async function loadCompleteSchema(path: string): Promise<SchemaFile> {
  const file = await loadSchemaFile(path)
  if (file.missingIds.length > 0)
    throw new CliError(
      `${path} has no id for ${file.missingIds.join(", ")}. Run \`powcket dev\` to add what's missing, then commit the file.`,
    )
  return file
}

/** Explains why a schema can't be applied and what to do about it. */
export function describeRefusal(error: MigrationError, schemaPath: string): string {
  if (error.reason === "unpulled")
    return [
      `This database has schema edits that ${schemaPath} doesn't include.`,
      "Run `powcket pull` with this database, commit the result, then deploy again.",
      "Nothing was changed.",
    ].join("\n")
  const hint = "If that's what you want, run `powcket apply --allow-destructive`."
  return [error.message, "Nothing was changed.", ...(error.reason === "destructive" ? [hint] : [])].join("\n")
}

/** Describes any error. Never includes a database address, because those can contain a password. */
export function describeError(error: unknown): string {
  return describe(error).replace(/[a-z][a-z0-9+.-]*:\/\/\S*@\S*/gi, "the given address")
}

function describe(error: unknown): string {
  if (error instanceof CliError || error instanceof SchemaError) return error.message
  if (error instanceof SchemaFileError || error instanceof MigrationError) return error.message
  if (error instanceof AggregateError && error.errors.length > 0) return describe(error.errors[0])
  if (!(error instanceof Error)) return String(error)
  const { code, port } = error as NodeJS.ErrnoException & { port?: number }
  if (code === "EADDRINUSE") return `Port ${port} is already in use. Choose another one with --port.`
  // Errors from the database, the network and the file system have a code. Anything else is a bug in powcket.
  return code ? error.message : `powcket ran into a bug.\n${error.stack ?? error.message}`
}
