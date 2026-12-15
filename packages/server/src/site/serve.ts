import { watch } from "node:fs"
import { readFile } from "node:fs/promises"
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http"
import { extname, join } from "node:path"
import type { Auth } from "../auth/auth.ts"
import type { RunningServer } from "../server.ts"
import { checkSite } from "./check.ts"
import { createReader } from "./content.ts"
import type { PagePlan, SitePlan } from "./plan.ts"
import { formatProblem, SiteError, type Problem } from "./problems.ts"
import { readSite, type SiteFiles } from "./read.ts"
import { addressesOf, renderPage } from "./render.ts"
import { toDocument } from "./seo.ts"
import { contentFromStore } from "./sources.ts"
import { escapeHtml } from "./values.ts"

export type SiteServer = {
  port: number
  /** The website's address for someone who has the admin open at this host. Always the other name, so cookies stay apart. */
  addressFor(adminHost: string): string
  /** Reloads open pages. */
  changed(): void
  close(): Promise<void>
}

/** Where open pages hear that something changed. */
const CHANGES = "/_powcket/changes"
const PREVIEW = "powcket-preview"
const PORTS_TRIED = 10
const SETTLE_MS = 100
const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".json": "application/json",
  ".txt": "text/plain; charset=utf-8",
  ".xml": "application/xml",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".avif": "image/avif",
  ".ico": "image/x-icon",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".pdf": "application/pdf",
  ".mp4": "video/mp4",
  ".webm": "video/webm",
}

type Checked = { site: SiteFiles | undefined; plan: SitePlan | undefined; problems: Problem[] }

/** Serves the website in `siteDir` for `powcket dev`, on the first free port of the ten from `firstPort`. */
export async function serveSite(options: {
  siteDir: string
  firstPort: number
  adminPort(): number
  content(): ReturnType<RunningServer["content"]>
  auth(): Auth
}): Promise<SiteServer> {
  const { siteDir, content, auth, adminPort } = options
  const listeners = new Set<ServerResponse>()
  let checked: Promise<Checked> | undefined
  let checkedSchema: unknown

  /** The website as it is now, read again after a change to its files or to the content types. */
  const load = (): Promise<Checked> => {
    const { schema } = content()
    if (!checked || schema !== checkedSchema) {
      checkedSchema = schema
      checked = (async () => {
        try {
          const { site, problems } = await readSite(siteDir)
          const result = checkSite(site, schema)
          return { site, plan: result.plan, problems: [...problems, ...result.problems] }
        } catch (error) {
          if (error instanceof SiteError) return { site: undefined, plan: undefined, problems: error.problems }
          throw error
        }
      })()
    }
    return checked
  }

  const changed = () => {
    checked = undefined
    for (const listener of listeners) listener.write("data: change\n\n")
  }

  /** Follows the admin's messages, as `onPreviewChange` in the SDK does, and reloads when something changes. */
  const script = () => `<script>
(() => {
  new EventSource(${JSON.stringify(CHANGES)}).onmessage = () => location.reload()
  if (window.parent === window) return
  const admin = location.protocol + "//" + (location.hostname === "localhost" ? "127.0.0.1" : "localhost") + ":" + ${adminPort()}
  addEventListener("message", ({ data, origin, source }) => {
    if (origin !== admin || source !== window.parent) return
    if (data?.type !== "powcket:changed" || typeof data.key !== "string") return
    const address = new URL(location.href)
    address.searchParams.set(${JSON.stringify(PREVIEW)}, data.key)
    history.replaceState(history.state, "", address.href)
    location.reload()
  })
  window.parent.postMessage({ type: "powcket:ready", loaded: document.readyState === "complete" }, admin)
})()
</script>`

  const message = (title: string, lines: string[]) => `<!DOCTYPE html>
<html lang="en">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${escapeHtml(title)}</title></head>
<body style="font-family: system-ui, sans-serif; margin: 2rem">
<h1>${escapeHtml(title)}</h1>
${lines.length > 0 ? `<pre style="white-space: pre-wrap">${escapeHtml(lines.join("\n"))}</pre>` : ""}${script()}
</body>
</html>
`

  async function answer(request: IncomingMessage, response: ServerResponse): Promise<void> {
    const send = (status: number, body: string | Uint8Array, type = TYPES[".html"]!, headers: Record<string, string> = {}) => {
      response.writeHead(status, { "content-type": type, "cache-control": "no-store", "x-content-type-options": "nosniff", ...headers })
      response.end(request.method === "HEAD" ? undefined : body)
    }
    if (request.method !== "GET" && request.method !== "HEAD") return send(405, "Only GET works here.\n", TYPES[".txt"], { allow: "GET, HEAD" })
    // Read as a path on this website: on its own, "//a/b" would be the address of another one.
    const url = new URL(`http://localhost/${(request.url ?? "/").replace(/^\/+/, "")}`)
    let path: string
    try {
      path = decodeURIComponent(url.pathname)
    } catch {
      return send(404, "Not found\n", TYPES[".txt"])
    }
    // Only what is listed in site/ is served, and nothing outside it can be named.
    if (/[\\\0]/.test(path) || path.split("/").some((part) => part === ".." || part === ".")) return send(404, "Not found\n", TYPES[".txt"])

    if (path === CHANGES) {
      response.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-store", connection: "keep-alive" })
      response.write(": listening\n\n")
      listeners.add(response)
      request.on("close", () => listeners.delete(response))
      return
    }
    if (path.length > 1 && path.endsWith("/")) return send(308, "", TYPES[".txt"], { location: `${url.pathname.replace(/\/+$/, "")}${url.search}` })

    let now
    try {
      now = content()
    } catch {
      return send(503, message("powcket is starting", []))
    }
    const { site, plan, problems } = await load()
    if (site) {
      const file = path === "/styles.css" && site.styles !== undefined ? "styles.css"
        : path.startsWith("/scripts/") && site.scripts.includes(path.slice("/scripts/".length)) ? `scripts${path.slice("/scripts".length)}`
        : site.public.includes(path.slice(1)) ? `public${path}`
        : undefined
      if (file !== undefined) return send(200, await readFile(join(siteDir, ...file.split("/"))), TYPES[extname(file).toLowerCase()] ?? "application/octet-stream")
    }
    if (!plan || problems.length > 0) return send(500, message("The website has mistakes", problems.map(formatProblem)))

    const key = url.searchParams.get(PREVIEW)
    let stage: "draft" | "published" = "published"
    if (key) {
      const access = await auth().accessForToken(key)
      if (access?.kind !== "preview") return send(403, message("This preview has expired. Open it again from the editor.", []))
      stage = "draft"
    }
    const reader = createReader(contentFromStore({ ...now, stage, filesBase: await now.filesBase() }).source)
    const draw = async (page: PagePlan, at: Parameters<typeof renderPage>[2]) => {
      const rendered = await renderPage(plan, page, at, reader)
      return toDocument(plan, page, rendered, { files: (address) => address, bodyEnd: script() })
    }

    const exact = plan.pages.find((page) => !page.each && page.address === path)
    if (exact) return send(200, await draw(exact, { address: path, entry: undefined }))
    for (const page of plan.pages) {
      if (!page.each || !matches(page.address, path)) continue
      const found = (await addressesOf(page, reader)).pages.find((at) => at.address === path)
      if (found) return send(200, await draw(page, found))
    }
    const missing = plan.pages.find((page) => page.address === "/404" && !page.each)
    if (missing) return send(404, await draw(missing, { address: "/404", entry: undefined }))
    return send(404, message("There is no page here", []))
  }

  const handle = (request: IncomingMessage, response: ServerResponse) => {
    answer(request, response).catch((error: unknown) => {
      const lines = error instanceof SiteError ? error.problems.map(formatProblem) : [(error as Error).stack ?? String(error)]
      if (response.headersSent) return response.destroy()
      response.writeHead(500, { "content-type": TYPES[".html"]!, "cache-control": "no-store" })
      response.end(message("This page couldn't be drawn", lines))
    })
  }

  const servers = await listenNear(options.firstPort, handle)
  const port = (servers[0]!.address() as { port: number }).port

  let timer: NodeJS.Timeout | undefined
  const watcher = watch(siteDir, { recursive: true }, () => {
    clearTimeout(timer)
    timer = setTimeout(changed, SETTLE_MS)
  })
  watcher.on("error", (error) => console.error(`Can't watch ${siteDir} any more: ${error.message}. Restart powcket.`))

  return {
    port,
    addressFor(adminHost) {
      const name = new URL(`http://${adminHost}`).hostname
      return `http://${name === "localhost" ? "127.0.0.1" : "localhost"}:${port}`
    },
    changed,
    async close() {
      clearTimeout(timer)
      watcher.close()
      for (const listener of listeners) listener.end()
      listeners.clear()
      await Promise.all(
        servers.map((server) => new Promise<void>((resolve) => (server.close(() => resolve()), server.closeAllConnections()))),
      )
    },
  }
}

/** Whether an address can be one of a page per entry, such as /news/kopi for /news/[slug]. */
function matches(pattern: string, path: string): boolean {
  const source = pattern.split(/\[[^\]]+\]/).map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("[^/]+")
  return new RegExp(`^${source}$`).test(path)
}

/**
 * Listens at 127.0.0.1 and, where this computer has it, ::1, on the first port from `first` that both have free.
 * Port 0 takes any.
 */
async function listenNear(first: number, handle: (request: IncomingMessage, response: ServerResponse) => void): Promise<Server[]> {
  const tryListen = (host: string, port: number) =>
    new Promise<Server>((resolve, reject) => {
      const server = createServer(handle)
      server.once("error", reject)
      server.listen(port, host, () => {
        server.off("error", reject)
        resolve(server)
      })
    })
  const close = (server: Server) => new Promise<void>((resolve) => server.close(() => resolve()))
  let lastError: unknown
  for (let n = 0; n < (first === 0 ? 1 : PORTS_TRIED); n++) {
    let four: Server
    try {
      four = await tryListen("127.0.0.1", first === 0 ? 0 : first + n)
    } catch (error) {
      lastError = error
      continue
    }
    const port = (four.address() as { port: number }).port
    try {
      return [four, await tryListen("::1", port)]
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code
      // Without IPv6, localhost is 127.0.0.1 only.
      if (code === "EADDRNOTAVAIL" || code === "EAFNOSUPPORT") return [four]
      await close(four)
      lastError = error
    }
  }
  throw lastError
}
