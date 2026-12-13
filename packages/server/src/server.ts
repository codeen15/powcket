import { serve, type ServerType } from "@hono/node-server"
import type { SchemaDef } from "@powcket/schema"
import { parseSchema } from "@powcket/schema/validate"
import { Hono } from "hono"
import { createApp } from "./api/app.ts"
import { createAuth, type Auth } from "./auth/auth.ts"
import { createLimiter } from "./auth/limiter.ts"
import { createAuthTables } from "./auth/tables.ts"
import { createStore } from "./content/store.ts"
import { defaultDatabaseUrl, openDatabase } from "./db/open.ts"
import { applySchema, startSchema } from "./migrate/apply.ts"
import type { MigrationPlan } from "./migrate/plan.ts"
import { createSchemaControl, type SchemaFileLink } from "./schema-control.ts"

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
  /** Deletes content the schema has no place for, instead of refusing to start. */
  allowDestructive?: boolean
  /** In dev: the schema file, where content type changes made in the admin are saved. */
  schemaFile?: SchemaFileLink
}
export type RunningServer = {
  url: string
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

  const db = openDatabase(options.databaseUrl ?? defaultDatabaseUrl())
  try {
    const auth = createAuth(db)
    const limiter = createLimiter()
    const started = await startSchema(db, options.schema, { allowDestructive: options.allowDestructive })
    await createAuthTables(db)
    const setupCode = await auth.createSetupCode()

    let served = started.schema
    let current!: Hono
    // Requests that already started finish on the app they started with.
    const switchTo = (def: SchemaDef) => {
      const schema = parseSchema(def)
      const store = createStore(db, schema)
      current = createApp({ db, store, def, schema, schemaControl, auth, limiter, publicUrl, trustProxy })
      served = def
    }
    const schemaControl = createSchemaControl({ db, auth, current: () => served, switchTo, file: options.schemaFile })
    switchTo(served)
    const app = new Hono()
    app.all("*", (c) => current.fetch(c.req.raw, c.env))

    const server = await listen(app, host, port)
    const address = server.address()
    const actualPort = typeof address === "object" && address ? address.port : port
    return {
      url: `http://${host.includes(":") ? `[${host}]` : host}:${actualPort}`,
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
        await new Promise<void>((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())))
        await db.close()
      },
    }
  } catch (error) {
    await db.close()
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

function listen(app: Hono, hostname: string, port: number): Promise<ServerType> {
  return new Promise((resolve, reject) => {
    const server = serve({ fetch: app.fetch, hostname, port }, () => {
      server.off("error", reject)
      resolve(server)
    })
    server.once("error", reject)
  })
}
