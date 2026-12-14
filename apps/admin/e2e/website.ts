import { createServer } from "node:http"
import { build } from "vite"
import { createClient } from "../../../packages/sdk/src/index.ts"
import { previewKey } from "../../../packages/sdk/src/preview.ts"
import { readWebhook, type WebhookEvent } from "../../../packages/sdk/src/webhooks.ts"
import type { Schema } from "./powcket.schema.ts"
import { BASE_URL, powcket } from "./support.ts"

const PORT = 4460
export const WEBSITE = `http://127.0.0.1:${PORT}`

export type Website = {
  /** The events of each webhook request whose signature was right. */
  received: WebhookEvent[][]
  /** The secret of the webhook, which powcket shows once. */
  secret: string | undefined
  stop(): Promise<void>
  start(): Promise<void>
}

/** Bundles a script for the browser, as a website's own build would. */
async function bundle(name: string): Promise<string> {
  const result = await build({
    configFile: false,
    logLevel: "error",
    build: { write: false, minify: false, lib: { entry: `${import.meta.dirname}/website/${name}.ts`, formats: ["es"], fileName: name } },
  })
  const [{ output }] = result as unknown as [{ output: [{ code: string }] }]
  return output[0].code
}

const escapeHtml = (text: string) => text.replaceAll("&", "&amp;").replaceAll("<", "&lt;")

/**
 * A small website that uses the SDK. `/news/<slug>` is drawn on the server and listens for changes, `/static?slug=`
 * is drawn in the browser, `/plain/<slug>` doesn't listen, and `/hook` takes webhooks.
 */
export async function startWebsite(): Promise<Website> {
  const token = powcket("token", "create", "e2e website", "--scope", "read")
  const scripts = new Map([
    ["/listen.js", await bundle("listen")],
    ["/static.js", await bundle("static")],
  ])
  const page = (title: string, script = "") =>
    `<!doctype html><html lang="en"><meta charset="utf-8"><title>Website</title>
    <body data-cms="${BASE_URL}" data-token="${token}" style="font: 16px sans-serif; height: 3000px; padding: 8px">
    <h1>${escapeHtml(title)}</h1><p>The website</p>${script}`
  const titleAt = async (slug: string, address: URL) => {
    const cms = createClient<Schema>({ url: BASE_URL, token, preview: previewKey(address) })
    return (await cms.news.findOne({ where: { slug } }))?.title ?? "Not found"
  }

  const website: Website = { received: [], secret: undefined, start, stop }
  let server: ReturnType<typeof createServer> | undefined

  async function start() {
    server = createServer(async (request, response) => {
      const address = new URL(request.url!, WEBSITE)
      const html = (text: string) => response.writeHead(200, { "content-type": "text/html", "cache-control": "no-store" }).end(text)
      const script = scripts.get(address.pathname)
      const [, kind, slug = ""] = address.pathname.split("/").map(decodeURIComponent)
      if (script) return response.writeHead(200, { "content-type": "text/javascript" }).end(script)
      if (kind === "news") return html(page(await titleAt(slug, address), '<script type="module" src="/listen.js"></script>'))
      if (kind === "plain") return html(page(await titleAt(slug, address)))
      if (kind === "static") return html(page("", '<script type="module" src="/static.js"></script>'))
      if (kind === "escape") return html(page("Still here", "<script>try { top.location = 'http://127.0.0.1:4460/plain/x' } catch {}</script>"))
      if (kind === "hook") {
        const chunks: Buffer[] = []
        for await (const chunk of request) chunks.push(chunk)
        const headers = Object.entries(request.headers) as [string, string][]
        try {
          website.received.push(await readWebhook(new Request(address, { method: "POST", headers, body: Buffer.concat(chunks) }), website.secret))
          return response.writeHead(204).end()
        } catch {
          return response.writeHead(401).end()
        }
      }
      return response.writeHead(404).end()
    })
    await new Promise<void>((resolve, reject) => server!.once("error", reject).listen(PORT, "127.0.0.1", resolve))
  }
  async function stop() {
    server?.closeAllConnections()
    await new Promise((resolve) => (server ? server.close(resolve) : resolve(null)))
    server = undefined
  }
  await start()
  return website
}
