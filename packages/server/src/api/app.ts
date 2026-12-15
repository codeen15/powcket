import { fileURLToPath } from "node:url"
import type { SchemaDef } from "@powcket/schema"
import type { ParsedSchema } from "@powcket/schema/validate"
import { Hono, type Context } from "hono"
import { bodyLimit } from "hono/body-limit"
import { cors } from "hono/cors"
import type { Store } from "../content/store.ts"
import type { Db } from "../db/open.ts"
import { ApiError } from "../errors.ts"
import { filesBase, hostOf, usableFilesUrl } from "../files/domain.ts"
import { MAX_THUMBNAIL, type Files } from "../files/files.ts"
import { findUsage } from "../files/usage.ts"
import { frameOrigins } from "../preview.ts"
import type { Releases } from "../releases/releases.ts"
import type { SchemaControl } from "../schema-control.ts"
import type { Webhooks } from "../webhooks/webhooks.ts"
import { checkOrigin, identify, routesOf, type Env } from "./access.ts"
import { addAdminRoutes } from "./admin.ts"
import { addAuthRoutes, type AuthRouteOptions } from "./auth.ts"
import { addContentRoutes } from "./content.ts"
import { addFileRoutes, addFileSettings, takesFile } from "./files.ts"
import { addPreviewRoutes } from "./preview.ts"
import { addReleaseRoutes } from "./releases.ts"
import { addSchemaRoutes } from "./schema.ts"
import { addWebhookRoutes } from "./webhooks.ts"

const MAX_BODY = 5 * 1024 * 1024

const ADMIN_DIR = fileURLToPath(new URL("../../admin/", import.meta.url))

export type AppOptions = AuthRouteOptions & {
  db: Db
  store: Store
  def: SchemaDef
  schema: ParsedSchema
  files: Files
  releases: Releases
  /** Called when a release was scheduled or unscheduled. */
  onScheduleChange?: () => void
  webhooks: Webhooks
  /** Previews and saves changes to content types. */
  schemaControl: SchemaControl
  /** The built admin. Defaults to `admin/` in this package. */
  adminDir?: string
  /** In dev: the website's address for someone who has the admin open at this host, when Settings has none. */
  websiteFor?: ((adminHost: string) => string | undefined) | undefined
}

/**
 * The REST API. `limiter` is shared by the apps before and after a reload. `publicUrl` is the address people
 * use, such as https://cms.example.com.
 */
export function createApp(options: AppOptions): Hono {
  const { db, store, def, schema, files, auth, publicUrl } = options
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

  // Only files are served on the files domain, so nothing that was uploaded shares an address with a session.
  app.use(async (c, next) => {
    const { host, pathname } = new URL(c.req.url)
    if (pathname.startsWith("/files/") || (publicUrl !== undefined && host === hostOf(publicUrl))) return next()
    const filesUrl = await usableFilesUrl(db, publicUrl)
    if (filesUrl !== null && host === hostOf(filesUrl)) return c.text("Not found\n", 404, { "Cache-Control": "no-store" })
    return next()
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

  // Browsers let any website send plain forms and text here, but not JSON. Files are guarded by the origin check below.
  app.use(async (c, next) => {
    const type = c.req.header("content-type")?.split(";")[0]?.trim().toLowerCase()
    if (c.req.method !== "GET" && c.req.method !== "HEAD" && type !== "application/json" && !takesFile(c.req.method, c.req.path))
      throw new ApiError("unsupported_media", "Send this request with Content-Type: application/json")
    await next()
  })
  app.use(checkOrigin(publicUrl))
  const limitTo = (maxSize: number, message: string) =>
    bodyLimit({
      maxSize,
      onError: () => {
        throw new ApiError("too_large", message)
      },
    })
  const limitBody = limitTo(MAX_BODY, "The request is larger than 5 MB")
  const limitThumbnail = limitTo(MAX_THUMBNAIL, "The preview is larger than 500 kB")
  app.use((c, next) => {
    const taking = takesFile(c.req.method, c.req.path)
    if (taking === "upload") return next() // has a limit of its own, and is never read as a whole
    return (taking === "thumbnail" ? limitThumbnail : limitBody)(c, next)
  })

  const route = routesOf(app, auth)
  route("GET", "/api/health", "open", (c) => c.json({ data: "ok" }))
  addAuthRoutes(route, options)
  const baseOf = (c: Context<Env>) => filesBase(db, publicUrl, c.req.url)
  addContentRoutes(route, store, schema, baseOf)
  addSchemaRoutes(route, db, def, options.schemaControl)
  addFileSettings(app, route, { db, files, publicUrl })
  addFileRoutes(app, route, { files, baseOf, usageOf: (id) => findUsage(db, schema, id) })
  addPreviewRoutes(route, { db, store, schema, auth, publicUrl, websiteFor: options.websiteFor })
  addWebhookRoutes(route, options.webhooks)
  addReleaseRoutes(route, options.releases, options.onScheduleChange)
  // The website in dev answers at both names, and the admin may be open at either.
  const devWebsites = ["127.0.0.1", "localhost"].flatMap((host) => options.websiteFor?.(host) ?? [])
  addAdminRoutes(app, options.adminDir ?? ADMIN_DIR, () => frameOrigins(db, schema, devWebsites))
  return app as unknown as Hono
}
