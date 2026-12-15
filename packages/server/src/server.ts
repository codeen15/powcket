import { serve } from "@hono/node-server"
import type { IncomingMessage, Server, ServerResponse } from "node:http"
import type { Socket } from "node:net"
import type { SchemaDef } from "@powcket/schema"
import { parseSchema, sameSchema, type ParsedSchema } from "@powcket/schema/validate"
import { Hono } from "hono"
import { createApp } from "./api/app.ts"
import { createAuth, type Auth } from "./auth/auth.ts"
import { createLimiter } from "./auth/limiter.ts"
import { createAuthTables } from "./auth/tables.ts"
import { createStore, type Store } from "./content/store.ts"
import { defaultDatabaseUrl, openDatabase } from "./db/open.ts"
import { createFiles } from "./files/files.ts"
import { filesBase } from "./files/domain.ts"
import { openStorage, storageProblem, type Storage } from "./files/storage.ts"
import { applySchema, startSchema } from "./migrate/apply.ts"
import type { MigrationPlan } from "./migrate/plan.ts"
import { latestRevision } from "./migrate/revisions.ts"
import { createSchemaControl, type SchemaFileLink } from "./schema-control.ts"
import { createReleases, type Releases } from "./releases/releases.ts"
import { createScheduler, type Scheduler } from "./releases/scheduler.ts"
import { createRecorder } from "./webhooks/events.ts"
import { createSender, type Sender } from "./webhooks/sender.ts"
import { createWebhooks } from "./webhooks/webhooks.ts"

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
  /** Where files are kept: a folder, or s3://bucket/folder. Defaults to next to the database. */
  files?: string | undefined
  /** The largest file that can be uploaded, in MB. Defaults to 50. */
  maxUpload?: number | undefined
  /** Deletes content the schema has no place for, instead of refusing to start. */
  allowDestructive?: boolean
  /** In dev: the schema file, where content type changes made in the admin are saved. */
  schemaFile?: SchemaFileLink
  /** In production: how often, in milliseconds, to look for a schema revision written by another copy. Defaults to 3000. */
  followMs?: number
  /** How long, in milliseconds, someone sending a request may send nothing. Defaults to a minute. */
  idleMs?: number
  /** How long, in milliseconds, someone may stop reading an answer before the connection is ended. Defaults to 10 minutes. */
  stallMs?: number
  /** How long, in milliseconds, requests may take to finish when the server stops. Defaults to 5000. */
  closeMs?: number
  /** How long, in milliseconds, changes are collected before webhooks hear of them. Defaults to 2000. */
  webhookMs?: number | undefined
  /** In dev: the website's address for someone who has the admin open at this host, when Settings has none. */
  websiteFor?: (adminHost: string) => string | undefined
  /** Called shortly after something live changed. */
  onLiveChange?: () => void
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
  /** What the content is now, also after a reload. */
  content(): { store: Store; schema: ParsedSchema; filesBase(): Promise<string>; storage: Storage }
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
  const storage = openStorage(options.files, databaseUrl)
  const db = openDatabase(databaseUrl)
  let sender: Sender | undefined
  let scheduler: Scheduler | undefined
  const toWebhooks = createRecorder(() => sender?.wake())
  // A change is recorded inside its transaction, so whoever hears of it waits until that has ended.
  let liveTimer: NodeJS.Timeout | undefined
  const record: typeof toWebhooks = async (trx, event) => {
    await toWebhooks(trx, event)
    if (!options.onLiveChange) return
    clearTimeout(liveTimer)
    liveTimer = setTimeout(() => options.onLiveChange?.(), 100)
  }
  const files = createFiles(db, storage, (options.maxUpload ?? 50) * 1024 * 1024, { record })
  try {
    const auth = createAuth(db)
    const limiter = createLimiter(db)
    const started = await startSchema(db, options.schema, { allowDestructive: options.allowDestructive })
    await createAuthTables(db)
    const setupCode = await auth.createSetupCode()
    const problem = await storageProblem(storage)
    // A database used in dev can be a copy of the live one, whose website must not hear of it.
    const localOnly = options.schemaFile !== undefined
    sender = createSender(db, { localOnly, pauseMs: options.webhookMs })
    const webhooks = createWebhooks(db, sender, { localOnly })

    let served = started.schema
    let current!: Hono
    let currentContent!: { store: Store; schema: ParsedSchema }
    let releases!: Releases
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
      const store = createStore(db, schema, { record, leaveRelease: (trx, entity, id) => own.leave(trx, entity, id) })
      const own = createReleases(db, schema, store)
      releases = own
      currentContent = { store, schema }
      current = createApp({
        db, store, def, schema, files, webhooks, schemaControl, auth, limiter, publicUrl, trustProxy,
        websiteFor: options.websiteFor,
        releases: own,
        onScheduleChange: () => scheduler?.wake(),
      })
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

    const server = await listen(app, host, port, options.idleMs ?? 60_000, options.stallMs ?? 10 * 60_000)
    scheduler = createScheduler(db, () => releases)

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
    const url = `http://${host.includes(":") ? `[${host}]` : host}:${actualPort}`
    return {
      url,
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
      content: () => ({ ...currentContent, filesBase: () => filesBase(db, publicUrl, url), storage }),
      async close() {
        stopped = true
        clearTimeout(liveTimer)
        clearTimeout(timer)
        await following // a check that is running finishes before the database closes
        // A visitor can hold a download open for as long as they like, such as a paused video.
        const cutOff = setTimeout(() => server.closeAllConnections(), options.closeMs ?? 5000)
        try {
          await new Promise<void>((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())))
        } finally {
          clearTimeout(cutOff)
        }
        await scheduler?.stop()
        await sender?.stop()
        await db.close()
        await storage.close()
      },
    }
  } catch (error) {
    await scheduler?.stop()
    await sender?.stop()
    await db.close()
    await storage.close()
    throw error
  }
}

/** Returns the origin of a public url. Throws if it has more than that, because powcket needs a domain of its own. */
export function parsePublicUrl(text: string): string {
  const url = URL.canParse(text) ? new URL(text) : undefined
  const isOrigin = url && /^https?:$/.test(url.protocol) && url.href === `${url.origin}/`
  if (!isOrigin) throw new Error(`The public url must look like https://cms.example.com, without a path: ${text}`)
  return url.origin
}

function listen(app: Hono, hostname: string, port: number, idleMs: number, stallMs: number): Promise<Server> {
  return new Promise((resolve, reject) => {
    // Without options of its own, this is a plain HTTP server.
    const server = serve({ fetch: app.fetch, hostname, port }, () => {
      server.off("error", reject)
      resolve(server)
    }) as Server
    limitWaiting(server, idleMs, stallMs)
    server.once("error", reject)
  })
}

/**
 * Lets an upload take as long as it needs, but ends a connection on which nothing arrives any more. Someone who stops
 * reading a download may go on within `stallMs`, after which the connection is ended, or it could be held for ever.
 */
function limitWaiting(server: Server, idleMs: number, stallMs: number): void {
  server.requestTimeout = 0 // Node's own limit is 5 minutes for a whole request, which is short for a large file
  const latest = new WeakMap<Socket, { request: IncomingMessage; response: ServerResponse }>()
  server.on("request", (request, response) => latest.set(request.socket, { request, response }))
  server.setTimeout(idleMs, (socket: Socket) => {
    const open = latest.get(socket)
    // Everything was sent, so it's their turn to read, and they may take their time.
    if (open?.request.complete && !open.response.writableFinished) {
      // Node doesn't say again while nothing moves, so this looks once more. Anything read since gives them longer.
      const written = socket.bytesWritten
      const later = setTimeout(() => socket.bytesWritten === written && socket.destroy(), stallMs).unref()
      socket.once("close", () => clearTimeout(later))
      return
    }
    socket.destroy()
  })
}
