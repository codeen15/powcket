import { vi } from "vitest"
import type { MediaItem } from "../src/api/files.ts"

export type Reply = { status?: number; data?: unknown; error?: Record<string, unknown> }
export type Handler = Reply | ((request: { url: string; init: RequestInit; body: any }) => Reply)

/** The sidebar and the editor always ask about releases. Without an answer of its own, a test has none. */
const noReleases = (key: string): Reply | undefined => (/^GET \/api\/releases(\/entries\/[^/]+)?$/.test(key) ? { data: [] } : undefined)

/** Replaces fetch with answers keyed by "METHOD /path" (without the query). Anything else is a failed test. */
export function mockFetch(handlers: Record<string, Handler>) {
  const mock = vi.fn(async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const url = String(input)
    const key = `${init.method ?? "GET"} ${url.split("?")[0]}`
    const handler = handlers[key] ?? noReleases(key)
    if (!handler) throw new Error(`Unexpected request: ${key}`)
    const body = typeof init.body === "string" ? JSON.parse(init.body) : undefined
    const reply = typeof handler === "function" ? handler({ url, init, body }) : handler
    const status = reply.status ?? 200
    return new Response(JSON.stringify(reply.error ? { error: reply.error } : { data: reply.data ?? null }), {
      status,
      headers: { "content-type": "application/json" },
    })
  })
  vi.stubGlobal("fetch", mock)
  return mock
}

export const owner = { id: "u1", email: "ada@example.com", name: "Ada", role: "owner", createdAt: "2026-01-01T00:00:00.000Z" }
export const schema = { collections: { posts: { fields: { title: { type: "text" } } }, pages: { fields: {} } } }

/** A file as the API gives it. */
export const mediaItem = (change: Partial<MediaItem> = {}): MediaItem => ({
  id: "f1",
  url: "http://localhost/files/f1/photo.jpg",
  path: "/files/f1/photo.jpg",
  thumbnailPath: null,
  name: "photo.jpg",
  type: "image/jpeg",
  kind: "image",
  size: 2_200_000,
  width: 3000,
  height: 2000,
  alt: "",
  createdAt: "2026-12-01T00:00:00.000Z",
  createdBy: { kind: "user", name: "Ada" },
  ...change,
})
