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
/** Every admin answer: the browser takes the content type as sent, instead of guessing from the bytes. */
const NOSNIFF = { "X-Content-Type-Options": "nosniff" }
const pageHeaders = (frames: string[]) => ({
  "Content-Security-Policy": `default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; frame-src ${frames.join(" ") || "'none'"}; frame-ancestors 'none'`,
  "X-Frame-Options": "DENY",
  "Referrer-Policy": "same-origin",
})
/** The websites a page may show in a frame. Without them the admin still works, except for previews. */
type Frames = () => Promise<string[]>
const NOT_BUILT = "The admin has not been built yet. Run `pnpm --filter admin build` and restart the server.\n"

/**
 * Serves the built admin under /admin, and sends / there. Paths the admin doesn't know get the page, so its own routes
 * work, except under assets/: a file missing there is a chunk from another build, and the page in its place would only
 * fail to run as a script.
 */
export function addAdminRoutes(app: Hono<Env>, dir: string, allowedFrames: Frames): void {
  const frames: Frames = () =>
    allowedFrames().catch((error: Error) => {
      console.error("Couldn't read which websites can be previewed:", error.message)
      return []
    })
  app.get("/", (c) => c.redirect("/admin/", 302))
  // GET also answers HEAD.
  app.get("/admin", (c) => serve(c, dir, "", frames))
  app.get("/admin/*", (c) => serve(c, dir, c.req.path.slice("/admin/".length), frames))
}

async function serve(c: Context<Env>, dir: string, requested: string, frames: Frames): Promise<Response> {
  const root = await realpathOrNull(dir)
  if (root === null) return notBuilt(c)

  const file = requested === "" || requested.endsWith("/") ? null : await readInside(root, requested)
  if (file !== null) {
    const extension = extname(file.path).toLowerCase()
    const hashed = file.path.startsWith(root + sep + "assets" + sep)
    return c.body(file.bytes, 200, {
      ...NOSNIFF,
      "Content-Type": TYPES[extension] ?? "application/octet-stream",
      "Cache-Control": hashed ? "public, max-age=31536000, immutable" : "no-store",
      // A .html or .svg opened on its own can run scripts, so it gets the same limits as a page.
      ...(extension === ".html" || extension === ".svg" ? pageHeaders(await frames()) : {}),
    })
  }
  if (requested.startsWith("assets/")) return c.text("Not found\n", 404, { ...NOSNIFF, "Cache-Control": "no-store" })

  // Only a page needs index.html, so it is read here and not for every file.
  const page = await readInside(root, "index.html")
  if (page === null) return notBuilt(c)
  return c.body(page.bytes, 200, { ...NOSNIFF, ...pageHeaders(await frames()), "Content-Type": TYPES[".html"]!, "Cache-Control": "no-store" })
}

function notBuilt(c: Context<Env>): Response {
  return c.text(NOT_BUILT, 503, { ...NOSNIFF, "Cache-Control": "no-store" })
}

/** The file at `requested` inside `root` (already resolved), or null if it is missing, isn't a file or is outside. */
async function readInside(root: string, requested: string): Promise<{ path: string; bytes: Buffer<ArrayBuffer> } | null> {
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
    // The Buffer goes to the response as it is, without a copy.
    return { path, bytes: await readFile(path) }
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
