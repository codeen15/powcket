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
import { applySchema } from "./migrate/apply.ts"
import type { MigrationPlan } from "./migrate/plan.ts"

const LOCAL_HOSTS = new Set(["127.0.0.1", "::1", "localhost"])

export type ServerOptions = {
  schema: SchemaDef
  /** A postgres:// address or a SQLite file path. Defaults to DATABASE_URL, then ./powcket-data/data.db. */
  databaseUrl?: string
  port?: number | undefined
  host?: string
  /** Deletes content the schema has no place for, instead of refusing to start. */
  allowDestructive?: boolean
}
export type RunningServer = {
  url: string
  /** What starting the server changed in the database. */
  applied: MigrationPlan
  /** Accounts, invites and tokens. */
  auth: Auth
  /** Switches to a changed schema. If that fails, the server keeps using the old one. */
  reload(schema: SchemaDef, options?: { allowDestructive?: boolean }): Promise<MigrationPlan>
  close(): Promise<void>
}

/** Applies the schema to the database, then serves the API. Throws a MigrationError if it can't be applied. */
export async function startServer(options: ServerOptions): Promise<RunningServer> {
  const { port = 4400, host = "127.0.0.1" } = options
  if (!LOCAL_HOSTS.has(host))
    throw new Error(`powcket has no authentication yet, so it can't listen on "${host}". Use 127.0.0.1.`)

  const db = openDatabase(options.databaseUrl ?? defaultDatabaseUrl())
  try {
    const auth = createAuth(db)
    const limiter = createLimiter()
    const appFor = (def: SchemaDef) => {
      const schema = parseSchema(def)
      return createApp({ db, store: createStore(db, schema), def, schema, auth, limiter })
    }
    const applied = await applySchema(db, options.schema, { source: "file", allowDestructive: options.allowDestructive })
    await createAuthTables(db)
    let current = appFor(options.schema)
    const app = new Hono()
    // Stops a website from reaching this server by pointing its own domain at 127.0.0.1.
    app.use(async (c, next) => {
      const { hostname } = new URL(c.req.url)
      if (LOCAL_HOSTS.has(hostname.replace(/^\[|\]$/g, ""))) return next()
      const message = `This server doesn't answer requests for "${hostname}"`
      return c.json({ error: { code: "forbidden", message, issues: [] } }, 403)
    })
    app.all("*", (c) => current.fetch(c.req.raw, c.env))

    const server = await listen(app, host, port)
    const address = server.address()
    const actualPort = typeof address === "object" && address ? address.port : port
    return {
      url: `http://${host.includes(":") ? `[${host}]` : host}:${actualPort}`,
      applied,
      auth,
      async reload(schema, { allowDestructive } = {}) {
        const plan = await applySchema(db, schema, { source: "file", allowDestructive })
        current = appFor(schema)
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

function listen(app: Hono, hostname: string, port: number): Promise<ServerType> {
  return new Promise((resolve, reject) => {
    const server = serve({ fetch: app.fetch, hostname, port }, () => {
      server.off("error", reject)
      resolve(server)
    })
    server.once("error", reject)
  })
}
