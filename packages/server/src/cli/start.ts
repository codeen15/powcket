import type { Io, Settings } from "../cli.ts"
import { MigrationError } from "../migrate/apply.ts"
import { startServer, type RunningServer } from "../server.ts"
import { forWriting, withDatabase } from "./database.ts"
import { describeRefusal, formatPlan, joinLink, loadCompleteSchema } from "./output.ts"

export async function start({ schemaPath, databaseUrl, port, host, publicUrl, trustProxy, files, maxUpload }: Settings, io: Io): Promise<number> {
  const { schema } = await loadCompleteSchema(schemaPath)
  await withDatabase(forWriting(databaseUrl), async () => {}) // reports connection problems clearly
  let server: RunningServer
  try {
    server = await startServer({ schema, databaseUrl, port, host, publicUrl, trustProxy, files, maxUpload })
  } catch (error) {
    if (!(error instanceof MigrationError)) throw error
    io.error(describeRefusal(error, schemaPath))
    return 1
  }
  if (server.applied.changes.length > 0) io.out(`${formatPlan(server.applied, true)}\n`)
  if (server.behindLive) io.error(behindLiveReminder(schemaPath))
  io.out(`powcket is running at ${publicUrl ?? server.url}\n  Files     ${server.storage.label}`)
  describeAccess(server, { publicUrl, trustProxy }, io)
  await stopped(io.signal)
  await server.close()
  return 0
}

/** For a server that started on live edits instead of the schema file. */
export const behindLiveReminder = (schemaPath: string): string =>
  `This database has schema edits made in the admin that ${schemaPath} doesn't include. The server uses them. Run powcket pull to bring them into your code.\n`

/** Says how to get in, and warns if files can't be stored or others could listen in. */
export function describeAccess(
  { url, setupCode, storage }: RunningServer,
  { publicUrl, trustProxy }: Pick<Settings, "publicUrl" | "trustProxy">,
  io: Io,
): void {
  if (storage.problem !== null) io.error(`\nFiles can't be stored: ${storage.problem}`)
  if (setupCode !== null)
    io.out(
      `\nOpen this link to create the owner account:\n  ${joinLink(publicUrl ?? url, setupCode)}\nOr enter this code: ${setupCode}`,
    )
  // powcket doesn't handle HTTPS itself, so there has to be a proxy.
  if (publicUrl?.startsWith("https:") && !trustProxy)
    io.error(
      "\nAll visitors seem to come from your proxy, so one visitor can block logging in for everyone. If the proxy sets X-Forwarded-For, add --trust-proxy.",
    )
  const isLocal = /^(127\.[\d.]+|\[::1\]|localhost)$/.test(new URL(url).hostname)
  if (!isLocal && !publicUrl?.startsWith("https:"))
    io.error(
      "\nPasswords and tokens can be read along the way without HTTPS. Put powcket behind an HTTPS proxy and set --public-url.",
    )
}

/** Waits until the command is asked to stop. */
export function stopped(signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal.aborted) resolve()
    else signal.addEventListener("abort", () => resolve(), { once: true })
  })
}
