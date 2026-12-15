import { watch } from "node:fs"
import { writeFile } from "node:fs/promises"
import { basename, dirname, resolve } from "node:path"
import type { Io, Settings } from "../cli.ts"
import { isPostgres } from "../db/open.ts"
import { MigrationError } from "../migrate/apply.ts"
import { parseSchemaFile, readSchemaText, saveSchemaFile, type SchemaFile } from "../schema-file/file.ts"
import { STARTER_FILE } from "../schema-file/write.ts"
import type { SchemaFileLink } from "../schema-control.ts"
import { startServer, type RunningServer } from "../server.ts"
import { siteDirOf } from "../site/read.ts"
import { serveSite, type SiteServer } from "../site/serve.ts"
import { forWriting, withDatabase } from "./database.ts"
import { describeError, describeRefusal, formatPlan } from "./output.ts"
import { behindLiveReminder, describeAccess, stopped } from "./start.ts"

// Editors often save in several steps, so this waits for them to finish.
const SETTLE_MS = 100

export async function dev({ schemaPath, databaseUrl, port, host, publicUrl, trustProxy, files, maxUpload }: Settings, io: Io): Promise<number> {
  await createIfMissing(schemaPath, io)
  let text = await readSchemaText(schemaPath)
  const file = await addMissingIds(parseSchemaFile(schemaPath, text), io)
  text = file.text

  await withDatabase(forWriting(databaseUrl), async () => {}) // reports connection problems clearly

  // Applying a saved file, and saving a change made in the admin, take turns in this queue.
  let queue = Promise.resolve()
  /** The file text the running schema came from. */
  let appliedText = text
  const schemaFile: SchemaFileLink = {
    path: schemaPath,
    exclusive(work) {
      const done = queue.then(work)
      queue = done.then(
        () => {},
        () => {},
      )
      return done
    },
    appliedText: () => appliedText,
    pendingText: () => (text === appliedText ? null : text),
    wrote(written) {
      text = written
      appliedText = written
    },
  }
  // The website starts first, because the server links to it.
  const siteDir = siteDirOf(schemaPath)
  let running: RunningServer | undefined
  let website: SiteServer | undefined
  if (siteDir)
    website = await serveSite({
      siteDir,
      firstPort: port === 0 ? 0 : (port ?? 4400) + 1,
      adminPort: () => Number(new URL(running!.url).port),
      content: () => {
        if (!running) throw new Error("powcket is starting")
        return running.content()
      },
      auth: () => running!.auth,
    })
  const site = website
  const options = {
    schema: file.schema, databaseUrl, port, host, publicUrl, trustProxy, files, maxUpload, schemaFile,
    ...(site && { websiteFor: (adminHost: string) => site.addressFor(adminHost), onLiveChange: () => site.changed() }),
  }
  let server: RunningServer | undefined
  try {
    server = await confirmLosses(
      (allowDestructive) => startServer({ ...options, allowDestructive }),
      schemaPath,
      io,
      io.signal,
    )
  } finally {
    if (!server) await site?.close()
  }
  if (!server) return 1
  running = server
  if (server.applied.changes.length > 0) io.out(`${formatPlan(server.applied, true)}\n`)
  if (server.behindLive) io.error(behindLiveReminder(schemaPath))
  io.out(`powcket is running at ${publicUrl ?? server.url}
  Database  ${isPostgres(databaseUrl) ? "PostgreSQL" : `SQLite, ${databaseUrl}`}
  Files     ${server.storage.label}
  Schema    ${schemaPath}${site ? `\n  Website   ${site.addressFor(new URL(publicUrl ?? server.url).host)}` : ""}

Save the schema file to change the database. Press Ctrl+C to stop.`)
  describeAccess(server, { publicUrl, trustProxy }, io)

  let question = new AbortController()

  const applySaved = async () => {
    if (io.signal.aborted) return
    question = new AbortController()
    const { signal } = question
    try {
      const saved = await readSchemaText(schemaPath)
      if (saved === text) return
      text = saved
      const changed = await addMissingIds(parseSchemaFile(schemaPath, saved), io)
      text = changed.text
      const plan = await confirmLosses(
        (allowDestructive) => server.reload(changed.schema, { allowDestructive }),
        schemaPath,
        io,
        AbortSignal.any([signal, io.signal]),
      )
      if (plan) {
        appliedText = changed.text
        site?.changed()
        io.out(formatPlan(plan, true))
      } else if (!signal.aborted && !io.signal.aborted) io.out("The server still uses the previous schema.")
    } catch (error) {
      io.error(`${describeError(error)}\nThe server still uses the previous schema.`)
    }
  }
  const onSave = async () => {
    // A question about an older version of the file no longer matters.
    if ((await readSchemaText(schemaPath).catch(() => text)) !== text) question.abort()
    queue = queue.then(applySaved)
  }

  let timer: NodeJS.Timeout | undefined
  const schedule = () => {
    clearTimeout(timer)
    timer = setTimeout(() => void onSave(), SETTLE_MS)
  }
  // Watching the folder keeps working when an editor replaces the file instead of writing to it.
  const path = resolve(schemaPath)
  const watcher = watch(dirname(path), (_event, name) => {
    if (name === null || name === basename(path)) schedule()
  })
  watcher.on("error", (error) => io.error(`Can't watch ${schemaPath} any more: ${error.message}. Restart powcket.`))
  schedule() // the file may have changed while the server was starting

  await stopped(io.signal)
  clearTimeout(timer)
  watcher.close()
  await queue
  await site?.close()
  await server.close()
  return 0
}

async function createIfMissing(path: string, io: Io): Promise<void> {
  try {
    await writeFile(path, STARTER_FILE, { flag: "wx" })
    io.out(`Created ${path}. Define your content in it.\n`)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error
  }
}

async function addMissingIds(file: SchemaFile, io: Io): Promise<SchemaFile> {
  if (file.missingIds.length === 0) return file
  const saved = await saveSchemaFile(file, file.schema)
  io.out(`Added ids to ${file.path} for ${file.missingIds.join(", ")}.\n`)
  return saved
}

/**
 * Runs `work`, and if that would delete content, asks whether to run it again and let it. Returns
 * undefined if the answer is no, or if there is no one to ask.
 */
async function confirmLosses<T>(
  work: (allowDestructive: boolean) => Promise<T>,
  schemaPath: string,
  io: Io,
  signal: AbortSignal,
): Promise<T | undefined> {
  try {
    return await work(false)
  } catch (error) {
    if (!(error instanceof MigrationError)) throw error
    if (error.reason !== "destructive" || !io.confirm) {
      io.error(describeRefusal(error, schemaPath))
      return undefined
    }
    io.out(error.message)
    if (await io.confirm("Delete this content?", signal)) return work(true)
    if (!signal.aborted) io.out("Nothing was deleted.")
    return undefined
  }
}
