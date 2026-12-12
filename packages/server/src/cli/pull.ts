import { describeChange, SchemaError, type Conflict } from "@powcket/schema/validate"
import type { Io, Settings } from "../cli.ts"
import { databaseExists } from "../db/open.ts"
import { mergeRevisions } from "../migrate/pull.ts"
import { listRevisions, type Revision } from "../migrate/revisions.ts"
import { saveSchemaFile, type SchemaFile } from "../schema-file/file.ts"
import { forReading, withDatabase } from "./database.ts"
import { CliError, loadCompleteSchema } from "./output.ts"
import { fetchRevisions, tokenFromEnv } from "./remote.ts"

export async function pull({ schemaPath, databaseUrl, url, prefer }: Settings, io: Io): Promise<number> {
  const file = await loadCompleteSchema(schemaPath)
  const revisions = url === undefined ? await readRevisions(databaseUrl) : await fetchRevisions(url, tokenFromEnv("drafts"))
  const result = merge(revisions, file, prefer)
  if (!result) {
    io.out(`Nothing to pull. ${schemaPath} includes every live edit.`)
    return 0
  }
  if (result.conflicts.length > 0) {
    io.error(`These were changed both live and in ${schemaPath}:\n\n${result.conflicts.map(describeConflict).join("\n\n")}

Nothing was changed. Choose a side with \`--prefer live\` or \`--prefer local\`,
or change the file to match the live version and pull again.`)
    return 1
  }
  await saveSchemaFile(file, result.schema)
  io.out(result.changes.map(describeChange).join("\n") || "The file already had these edits.")
  io.out(`\nUpdated ${schemaPath}. Commit it before you deploy.`)
  return 0
}

async function readRevisions(databaseUrl: string): Promise<Revision[]> {
  if (!databaseExists(databaseUrl)) throw new CliError(`There is no database at ${databaseUrl}.`)
  return withDatabase(forReading(databaseUrl), (db) => listRevisions(db.kysely, db.kind))
}

function merge(revisions: Revision[], { path, schema }: SchemaFile, prefer: Settings["prefer"]) {
  try {
    return mergeRevisions(revisions, schema, prefer)
  } catch (error) {
    if (!(error instanceof SchemaError)) throw error
    throw new CliError(`The live edits don't fit together with ${path}, so it was left alone.\n${error.message}`)
  }
}

function describeConflict({ path, live, local }: Conflict): string {
  const show = (side: unknown) => (side === undefined ? "deleted" : JSON.stringify(side))
  return `  ${path}\n    live:  ${show(live)}\n    local: ${show(local)}`
}
