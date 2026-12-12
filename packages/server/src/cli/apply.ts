import type { Io, Settings } from "../cli.ts"
import { applySchema, MigrationError } from "../migrate/apply.ts"
import { forWriting, withDatabase } from "./database.ts"
import { describeRefusal, formatPlan, loadCompleteSchema } from "./output.ts"

export async function apply({ schemaPath, databaseUrl, allowDestructive }: Settings, io: Io): Promise<number> {
  const { schema } = await loadCompleteSchema(schemaPath)
  return withDatabase(forWriting(databaseUrl), async (db) => {
    try {
      const plan = await applySchema(db, schema, { source: "file", allowDestructive })
      io.out(formatPlan(plan, true))
      io.out("\nThe database is up to date.")
      return 0
    } catch (error) {
      if (!(error instanceof MigrationError)) throw error
      io.error(describeRefusal(error, schemaPath))
      return 1
    }
  })
}
