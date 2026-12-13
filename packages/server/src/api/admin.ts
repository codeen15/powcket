import { readFile, realpath } from "node:fs/promises"
import { extname, resolve, sep } from "node:path"
import type { Context, Hono } from "hono"
import type { Env } from "./access.ts"

const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".woff2": "font/woff2",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".json": "application/json; charset=utf-8",
}
const PAGE_HEADERS = {
  "Content-Security-Policy": "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'",
  "X-Frame-Options": "DENY",
  "Referrer-Policy": "same-origin",
}
const NOT_BUILT = "The admin has not been built yet. Run `pnpm --filter admin build` and restart the server.\n"

/** Serves the built admin under /admin, and sends / there. Paths the admin doesn't know get the page, so its own routes work. */
export function addAdminRoutes(app: Hono<Env>, dir: string): void {
  app.get("/", (c) => c.redirect("/admin/", 302))
  // GET also answers HEAD.
  app.get("/admin", (c) => serve(c, dir, ""))
  app.get("/admin/*", (c) => serve(c, dir, c.req.path.slice("/admin/".length)))
}

async function serve(c: Context<Env>, dir: string, requested: string): Promise<Response> {
  const root = await realpathOrNull(dir)
  const page = root === null ? null : await readInside(root, "index.html")
  if (root === null || page === null) return c.text(NOT_BUILT, 503, { "Cache-Control": "no-store" })

  const file = requested === "" || requested.endsWith("/") ? null : await readInside(root, requested)
  if (file === null) return c.body(page.bytes, 200, { ...PAGE_HEADERS, "Content-Type": TYPES[".html"]!, "Cache-Control": "no-store" })
  const extension = extname(file.path).toLowerCase()
  const hashed = file.path.startsWith(root + sep + "assets" + sep)
  return c.body(file.bytes, 200, {
    "Content-Type": TYPES[extension] ?? "application/octet-stream",
    "Cache-Control": hashed ? "public, max-age=31536000, immutable" : "no-store",
    // A .html or .svg opened on its own can run scripts, so it gets the same limits as a page.
    ...(extension === ".html" || extension === ".svg" ? PAGE_HEADERS : {}),
  })
}

/** The file at `requested` inside `root` (already resolved), or null if it is missing, isn't a file or is outside. */
async function readInside(root: string, requested: string): Promise<{ path: string; bytes: Uint8Array<ArrayBuffer> } | null> {
  let relative: string
  try {
    relative = decodeURIComponent(requested)
  } catch {
    return null
  }
  if (relative.includes("\0")) return null
  const path = await realpathOrNull(resolve(root, relative))
  if (path === null || !path.startsWith(root + sep)) return null
  try {
    return { path, bytes: new Uint8Array(await readFile(path)) }
  } catch {
    return null // a folder, or unreadable
  }
}

async function realpathOrNull(path: string): Promise<string | null> {
  try {
    return await realpath(path)
  } catch {
    return null
  }
}
