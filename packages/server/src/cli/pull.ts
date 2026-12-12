import { describeChange, SchemaError, type Conflict } from "@powcket/schema/validate"
import type { Io, Settings } from "../cli.ts"
import { databaseExists } from "../db/open.ts"
import { pullSchema } from "../migrate/pull.ts"
import { saveSchemaFile } from "../schema-file/file.ts"
import { forReading, withDatabase } from "./database.ts"
import { CliError, loadCompleteSchema } from "./output.ts"

export async function pull({ schemaPath, databaseUrl, prefer }: Settings, io: Io): Promise<number> {
  const file = await loadCompleteSchema(schemaPath)
  if (!databaseExists(databaseUrl)) throw new CliError(`There is no database at ${databaseUrl}.`)
  const result = await withDatabase(forReading(databaseUrl), (db) => pullSchema(db, file.schema, prefer)).catch(
    (error: unknown) => {
      if (!(error instanceof SchemaError)) throw error
      throw new CliError(`The live edits don't fit together with ${schemaPath}, so it was left alone.\n${error.message}`)
    },
  )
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

function describeConflict({ path, live, local }: Conflict): string {
  const show = (side: unknown) => (side === undefined ? "deleted" : JSON.stringify(side))
  return `  ${path}\n    live:  ${show(live)}\n    local: ${show(local)}`
}
