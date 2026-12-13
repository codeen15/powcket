import { fileURLToPath } from "node:url"
import type { SchemaDef } from "@powcket/schema"
import type { ParsedSchema } from "@powcket/schema/validate"
import { Hono } from "hono"
import { bodyLimit } from "hono/body-limit"
import { cors } from "hono/cors"
import type { Store } from "../content/store.ts"
import type { Db } from "../db/open.ts"
import { ApiError } from "../errors.ts"
import type { SchemaControl } from "../schema-control.ts"
import { checkOrigin, identify, routesOf, type Env } from "./access.ts"
import { addAdminRoutes } from "./admin.ts"
import { addAuthRoutes, type AuthRouteOptions } from "./auth.ts"
import { addContentRoutes } from "./content.ts"
import { addSchemaRoutes } from "./schema.ts"

const MAX_BODY = 5 * 1024 * 1024

const ADMIN_DIR = fileURLToPath(new URL("../../admin/", import.meta.url))

export type AppOptions = AuthRouteOptions & {
  db: Db
  store: Store
  def: SchemaDef
  schema: ParsedSchema
  /** Previews and saves changes to content types. */
  schemaControl: SchemaControl
  /** The built admin. Defaults to `admin/` in this package. */
  adminDir?: string
}

/**
 * The REST API. `limiter` is shared by the apps before and after a reload. `publicUrl` is the address people
 * use, such as https://cms.example.com.
 */
export function createApp(options: AppOptions): Hono {
  const { db, store, def, schema, auth, publicUrl } = options
  const app = new Hono<Env>()

  app.onError((error, c) => {
    if (error instanceof ApiError) {
      const { code, message, issues, extra, status } = error
      return c.json({ error: { ...extra, code, message, issues } }, status)
    }
    console.error(error)
    return c.json({ error: { code: "internal", message: "Something went wrong on the server", issues: [] } }, 500)
  })
  app.notFound(async (c) => {
    if (c.req.path.startsWith("/api/")) await identify(c, auth)
    throw new ApiError("not_found", "There is nothing at this address")
  })

  // Nothing is cached unless a route says so.
  app.use(async (c, next) => {
    c.header("Cache-Control", "no-store")
    await next()
  })
  // Websites can use content from the browser with a token. Cookies never work from another website.
  const openToWebsites = cors({ origin: "*", allowHeaders: ["authorization", "content-type"], maxAge: 7200 })
  app.use("/api/content/*", openToWebsites)
  app.use("/api/singletons/*", openToWebsites)

  // Browsers let any website send plain forms and text here, but not JSON.
  app.use(async (c, next) => {
    const type = c.req.header("content-type")?.split(";")[0]?.trim().toLowerCase()
    if (c.req.method !== "GET" && c.req.method !== "HEAD" && type !== "application/json")
      throw new ApiError("unsupported_media", "Send this request with Content-Type: application/json")
    await next()
  })
  app.use(checkOrigin(publicUrl))
  app.use(
    bodyLimit({
      maxSize: MAX_BODY,
      onError: () => {
        throw new ApiError("too_large", "The request is larger than 5 MB")
      },
    }),
  )

  const route = routesOf(app, auth)
  route("GET", "/api/health", "open", (c) => c.json({ data: "ok" }))
  addAuthRoutes(route, options)
  addContentRoutes(route, store, schema)
  addSchemaRoutes(route, db, def, options.schemaControl)
  addAdminRoutes(app, options.adminDir ?? ADMIN_DIR)
  return app as unknown as Hono
}
