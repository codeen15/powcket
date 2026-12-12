import type { Io, Settings } from "../cli.ts"
import { databaseExists, openDatabase } from "../db/open.ts"
import { checkSchema, MigrationError } from "../migrate/apply.ts"
import { forReading, withDatabase } from "./database.ts"
import { describeRefusal, formatPlan, loadCompleteSchema } from "./output.ts"

export async function check({ schemaPath, databaseUrl }: Settings, io: Io): Promise<number> {
  const { schema } = await loadCompleteSchema(schemaPath)
  const exists = databaseExists(databaseUrl)
  if (!exists) io.out(`There is no database at ${databaseUrl} yet, so this is what a new one would get.\n`)
  // An empty database in memory stands in for one that doesn't exist.
  const open = exists ? forReading(databaseUrl) : () => openDatabase(":memory:")
  return withDatabase(open, async (db) => {
    try {
      const plan = await checkSchema(db, schema)
      io.out(formatPlan(plan))
      if (plan.blocked.length > 0) io.error("\nThis schema can't be applied until that content is fixed.")
      else if (plan.losses.length > 0)
        io.error("\nThis schema is only applied by `powcket apply --allow-destructive`, which deletes that content.")
      return plan.blocked.length > 0 || plan.losses.length > 0 ? 1 : 0
    } catch (error) {
      if (!(error instanceof MigrationError)) throw error
      io.error(describeRefusal(error, schemaPath))
      return 1
    }
  })
}
