import { serve, type ServerType } from "@hono/node-server"
import type { SchemaDef } from "@powcket/schema"
import { parseSchema } from "@powcket/schema/validate"
import { Hono } from "hono"
import { createApp } from "./api/app.ts"
import { createStore } from "./content/store.ts"
import { openDatabase } from "./db/open.ts"
import { createTables } from "./db/tables.ts"

const LOCAL_HOSTS = new Set(["127.0.0.1", "::1", "localhost"])

export type ServerOptions = {
  schema: SchemaDef
  /** A postgres:// address or a SQLite file path. Defaults to DATABASE_URL, then ./powcket-data/data.db. */
  databaseUrl?: string
  port?: number
  host?: string
}
export type RunningServer = { url: string; close(): Promise<void> }

export async function startServer(options: ServerOptions): Promise<RunningServer> {
  const { port = 4400, host = "127.0.0.1" } = options
  if (!LOCAL_HOSTS.has(host))
    throw new Error(`powcket has no authentication yet, so it can't listen on "${host}". Use 127.0.0.1.`)

  const schema = parseSchema(options.schema)
  const db = openDatabase(options.databaseUrl ?? (process.env.DATABASE_URL || "./powcket-data/data.db"))
  try {
    await createTables(db, schema)
    const app = new Hono()
    // Stops a website from reaching this server by pointing its own domain at 127.0.0.1.
    app.use(async (c, next) => {
      const { hostname } = new URL(c.req.url)
      if (LOCAL_HOSTS.has(hostname.replace(/^\[|\]$/g, ""))) return next()
      const message = `This server doesn't answer requests for "${hostname}"`
      return c.json({ error: { code: "forbidden", message, issues: [] } }, 403)
    })
    app.route("/", createApp(createStore(db, schema), schema))

    const server = await listen(app, host, port)
    const address = server.address()
    const actualPort = typeof address === "object" && address ? address.port : port
    return {
      url: `http://${host.includes(":") ? `[${host}]` : host}:${actualPort}`,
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
