import { serve, type ServerType } from "@hono/node-server"
import type { SchemaDef } from "@powcket/schema"
import { parseSchema, sameSchema } from "@powcket/schema/validate"
import { Hono } from "hono"
import { createApp } from "./api/app.ts"
import { createAuth, type Auth } from "./auth/auth.ts"
import { createLimiter } from "./auth/limiter.ts"
import { createAuthTables } from "./auth/tables.ts"
import { createStore } from "./content/store.ts"
import { defaultDatabaseUrl, openDatabase } from "./db/open.ts"
import { createFiles } from "./files/files.ts"
import { openStorage, type Storage } from "./files/storage.ts"
import { applySchema, startSchema } from "./migrate/apply.ts"
import type { MigrationPlan } from "./migrate/plan.ts"
import { latestRevision } from "./migrate/revisions.ts"
import { createSchemaControl, type SchemaFileLink } from "./schema-control.ts"

const STORAGE_CHECK_MS = 5000

export type ServerOptions = {
  schema: SchemaDef
  /** A postgres:// address or a SQLite file path. Defaults to DATABASE_URL, then ./powcket-data/data.db. */
  databaseUrl?: string
  port?: number | undefined
  /** The address to listen on. Defaults to 127.0.0.1, which only this computer can reach. */
  host?: string | undefined
  /** The address people use, such as https://cms.example.com. Needed behind an HTTPS proxy. */
  publicUrl?: string | undefined
  /** Believe the visitor's address in X-Forwarded-For. Only for servers that can't be reached without the proxy. */
  trustProxy?: boolean | undefined
  /** Where files are kept: a folder, or s3://bucket/folder. Defaults to POWCKET_FILES, then next to the database. */
  files?: string | undefined
  /** The largest file that can be uploaded, in MB. Defaults to 50. */
  maxUpload?: number | undefined
  /** Deletes content the schema has no place for, instead of refusing to start. */
  allowDestructive?: boolean
  /** In dev: the schema file, where content type changes made in the admin are saved. */
  schemaFile?: SchemaFileLink
  /** In production: how often, in milliseconds, to look for a schema revision written by another copy. Defaults to 3000. */
  followMs?: number
}
export type RunningServer = {
  url: string
  /** Where files are kept, and why that doesn't work if it doesn't. */
  storage: { label: string; problem: string | null }
  /** What starting the server changed in the database. */
  applied: MigrationPlan
  /** The database has live edits that the schema file doesn't include, and the server uses them. */
  behindLive: boolean
  /** Accounts, invites and tokens. */
  auth: Auth
  /** Creates the first owner. Null once there is one. */
  setupCode: string | null
  /** Switches to a changed schema. If that fails, the server keeps using the old one. */
  reload(schema: SchemaDef, options?: { allowDestructive?: boolean }): Promise<MigrationPlan>
  close(): Promise<void>
}

/**
 * Applies the schema to the database, then serves the API. After a plain restart it serves the live edits
 * made since the file was deployed. Throws a MigrationError if the schema can't be applied.
 */
export async function startServer(options: ServerOptions): Promise<RunningServer> {
  const { port = 4400, host = "127.0.0.1", trustProxy } = options
  const publicUrl = options.publicUrl === undefined ? undefined : parsePublicUrl(options.publicUrl)

  const databaseUrl = options.databaseUrl ?? defaultDatabaseUrl()
  const storage = openStorage(options.files ?? (process.env.POWCKET_FILES || undefined), databaseUrl)
  const db = openDatabase(databaseUrl)
  const files = createFiles(db, storage, (options.maxUpload ?? 50) * 1024 * 1024)
  try {
    const auth = createAuth(db)
    const limiter = createLimiter()
    const started = await startSchema(db, options.schema, { allowDestructive: options.allowDestructive })
    await createAuthTables(db)
    const setupCode = await auth.createSetupCode()
    const problem = await problemWith(storage)

    let served = started.schema
    let current!: Hono
    // The revision this copy serves, to tell when another copy has written a newer one.
    // Only when the newest revision holds the schema being served. Another copy may have written one since it
    // was applied, and then `otherwise` keeps the next check from taking the newer one for this one.
    const idServing = async (def: SchemaDef, otherwise: string | null) => {
      const newest = await latestRevision(db.kysely, db.kind)
      return newest && sameSchema(newest.schema, def) ? newest.id : otherwise
    }
    let servedId = await idServing(started.schema, null)
    let switches = 0
    let noting: Promise<void> = Promise.resolve()
    // Requests that already started finish on the app they started with.
    const serveSchema = (def: SchemaDef) => {
      const schema = parseSchema(def)
      const store = createStore(db, schema)
      current = createApp({ db, store, def, schema, files, schemaControl, auth, limiter, publicUrl, trustProxy })
      served = def
      switches++
    }
    const switchTo = (def: SchemaDef) => {
      serveSchema(def)
      // The change was just applied, so it is the newest revision, unless another copy wrote one since.
      noting = noting.then(async () => {
        servedId = await idServing(def, servedId).catch(() => servedId)
      })
    }
    const schemaControl = createSchemaControl({ db, auth, current: () => served, switchTo, file: options.schemaFile })
    serveSchema(served)
    const app = new Hono()
    app.all("*", (c) => current.fetch(c.req.raw, c.env))

    const server = await listen(app, host, port)

    // Production copies share one database, so they follow each other's live edits.
    let following: Promise<void> = Promise.resolve()
    let timer: NodeJS.Timeout | undefined
    let stopped = false
    if (!options.schemaFile) {
      const wait = options.followMs ?? 3000
      let failing = false
      const follow = async () => {
        try {
          await noting
          const before = switches
          const newest = await latestRevision(db.kysely, db.kind)
          // Not if this copy switched meanwhile, because what was read may be older than what it serves now.
          if (newest && newest.id !== servedId && switches === before) {
            serveSchema(newest.schema)
            servedId = newest.id
          }
          failing = false
        } catch (error) {
          if (!failing) console.error("Couldn't check for schema changes made by other copies:", (error as Error).message)
          failing = true
        }
      }
      const schedule = () => {
        if (stopped) return
        timer = setTimeout(() => {
          following = follow().then(schedule)
        }, wait)
        timer.unref()
      }
      schedule()
    }
    const address = server.address()
    const actualPort = typeof address === "object" && address ? address.port : port
    return {
      url: `http://${host.includes(":") ? `[${host}]` : host}:${actualPort}`,
      storage: { label: storage.label, problem },
      applied: started.plan,
      behindLive: started.behindLive,
      auth,
      setupCode,
      async reload(schema, { allowDestructive } = {}) {
        const plan = await applySchema(db, schema, { source: "file", allowDestructive })
        switchTo(schema)
        return plan
      },
      async close() {
        stopped = true
        clearTimeout(timer)
        await following // a check that is running finishes before the database closes
        await new Promise<void>((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())))
        await db.close()
        await storage.close()
      },
    }
  } catch (error) {
    await db.close()
    await storage.close()
    throw error
  }
}

/** Why files can't be stored, or null. Content works without them, so this never stops a start, or holds it up for long. */
async function problemWith(storage: Storage): Promise<string | null> {
  let timer: NodeJS.Timeout | undefined
  const late = new Promise<string>((resolve) => {
    timer = setTimeout(resolve, STORAGE_CHECK_MS, `${storage.label} didn't answer within ${STORAGE_CHECK_MS / 1000} seconds`)
  })
  const checked = storage.check().then(
    () => null,
    (error: Error) => error.message,
  )
  return Promise.race([checked, late]).finally(() => clearTimeout(timer))
}

/** Returns the origin of a public url. Throws if it has more than that, because powcket needs a domain of its own. */
export function parsePublicUrl(text: string): string {
  const url = URL.canParse(text) ? new URL(text) : undefined
  const isOrigin = url && /^https?:$/.test(url.protocol) && url.href === `${url.origin}/`
  if (!isOrigin) throw new Error(`The public url must look like https://cms.example.com, without a path: ${text}`)
  return url.origin
}

function listen(app: Hono, hostname: string, port: number): Promise<ServerType> {
  return new Promise((resolve, reject) => {
    const server = serve({ fetch: app.fetch, hostname, port }, () => {
      server.off("error", reject)
      resolve(server)
    })
    server.once("error", reject)
  })
}
