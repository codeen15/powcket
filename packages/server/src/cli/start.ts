import type { Io, Settings } from "../cli.ts"
import { MigrationError } from "../migrate/apply.ts"
import { startServer, type RunningServer } from "../server.ts"
import { forWriting, withDatabase } from "./database.ts"
import { describeRefusal, formatPlan, loadCompleteSchema } from "./output.ts"

export async function start({ schemaPath, databaseUrl, port }: Settings, io: Io): Promise<number> {
  const { schema } = await loadCompleteSchema(schemaPath)
  await withDatabase(forWriting(databaseUrl), async () => {}) // reports connection problems clearly
  let server: RunningServer
  try {
    server = await startServer({ schema, databaseUrl, port })
  } catch (error) {
    if (!(error instanceof MigrationError)) throw error
    io.error(describeRefusal(error, schemaPath))
    return 1
  }
  if (server.applied.changes.length > 0) io.out(`${formatPlan(server.applied, true)}\n`)
  io.out(`powcket is running at ${server.url}`)
  await stopped(io.signal)
  await server.close()
  return 0
}

/** Waits until the command is asked to stop. */
export function stopped(signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal.aborted) resolve()
    else signal.addEventListener("abort", () => resolve(), { once: true })
  })
}
