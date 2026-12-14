import { createHmac } from "node:crypto"
import { NextRequest } from "next/server"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

vi.mock("next/cache", () => ({ revalidatePath: vi.fn(), revalidateTag: vi.fn() }))

import { revalidatePath } from "next/cache"
import { POST } from "../app/api/revalidate/route.ts"
import { read } from "../lib/content.ts"
import { config, proxy } from "../proxy.ts"

// Requests are signed here with node:crypto, the way Standard Webhooks says, so this MIT example needs nothing from
// powcket's server to test its route.
const SECRET = `whsec_${Buffer.from("a secret for the tests").toString("base64")}`

function webhook(events: unknown[], sign: boolean | "wrong" = true): Request {
  const body = JSON.stringify({ events })
  const id = "msg_1"
  const timestamp = String(Math.floor(Date.now() / 1000))
  const headers: Record<string, string> = { "content-type": "application/json", "webhook-id": id, "webhook-timestamp": timestamp }
  if (sign) {
    const key = sign === "wrong" ? Buffer.from("another secret") : Buffer.from(SECRET.slice("whsec_".length), "base64")
    headers["webhook-signature"] = `v1,${createHmac("sha256", key).update(`${id}.${timestamp}.${body}`).digest("base64")}`
  }
  return new Request("http://localhost:3000/api/revalidate", { method: "POST", headers, body })
}

const entryEvent = (type: string, slug: string | null, more: object = {}, event = "entry.published") => ({
  id: "evt_1",
  at: "2026-12-14T09:00:00.000Z",
  event,
  kind: "collection",
  type,
  entry: { id: "e_1", slug, ...more },
})

const refreshed = () => vi.mocked(revalidatePath).mock.calls

beforeEach(() => {
  vi.stubEnv("POWCKET_WEBHOOK_SECRET", SECRET)
  vi.mocked(revalidatePath).mockClear()
})
afterEach(() => vi.unstubAllEnvs())

describe("POST /api/revalidate", () => {
  it("revalidates the paths a news event affects", async () => {
    const response = await POST(webhook([entryEvent("news", "a")]))
    expect(response.status).toBe(204)
    expect(refreshed()).toEqual([["/"], ["/news"], ["/news/a"]])
  })

  it("also refreshes the old address when a news entry gets another slug", async () => {
    await POST(webhook([entryEvent("news", "b", { previousSlug: "a" }, "entry.updated")]))
    expect(refreshed()).toEqual([["/"], ["/news"], ["/news/b"], ["/news/a"]])
  })

  it("refreshes each path once for several events", async () => {
    await POST(webhook([entryEvent("news", "a"), entryEvent("news", "b"), entryEvent("news", "a", {}, "entry.unpublished")]))
    expect(refreshed()).toEqual([["/"], ["/news"], ["/news/a"], ["/news/b"]])
  })

  it("revalidates the whitepapers list for a whitepaper", async () => {
    await POST(webhook([entryEvent("whitepapers", "guide")]))
    expect(refreshed()).toEqual([["/whitepapers", "layout"]])
  })

  it("revalidates the home page for the page with the slug home, and nothing for other pages", async () => {
    await POST(webhook([entryEvent("pages", "home")]))
    expect(refreshed()).toEqual([["/"]])
    vi.mocked(revalidatePath).mockClear()
    await POST(webhook([entryEvent("pages", "about")]))
    expect(refreshed()).toEqual([])
  })

  it("revalidates everything for a file event", async () => {
    const response = await POST(webhook([{ id: "evt_2", at: "2026-12-14T09:00:00.000Z", event: "file.updated", file: { id: "f_1" } }]))
    expect(response.status).toBe(204)
    expect(refreshed()).toEqual([["/", "layout"]])
  })

  it("answers a test event and refreshes nothing", async () => {
    const response = await POST(webhook([{ id: "evt_3", at: "2026-12-14T09:00:00.000Z", event: "test" }]))
    expect(response.status).toBe(204)
    expect(refreshed()).toEqual([])
  })

  it("answers 401 and refreshes nothing for a wrong signature", async () => {
    const response = await POST(webhook([entryEvent("news", "a")], "wrong"))
    expect(response.status).toBe(401)
    expect(refreshed()).toEqual([])
  })

  it("answers 401 and refreshes nothing for a missing signature", async () => {
    const response = await POST(webhook([entryEvent("news", "a")], false))
    expect(response.status).toBe(401)
    expect(refreshed()).toEqual([])
  })

  it("answers 401 and refreshes nothing when the secret isn't set", async () => {
    vi.stubEnv("POWCKET_WEBHOOK_SECRET", "")
    const response = await POST(webhook([entryEvent("news", "a")]))
    expect(response.status).toBe(401)
    expect(refreshed()).toEqual([])
  })
})

describe("read", () => {
  const urls: string[] = []
  const authorizations: (string | null)[] = []

  beforeEach(() => {
    urls.length = 0
    authorizations.length = 0
    vi.stubEnv("POWCKET_URL", "http://powcket.test")
    vi.stubEnv("POWCKET_TOKEN", "site-token")
    vi.stubGlobal("fetch", async (input: string, init: RequestInit) => {
      const authorization = new Headers(init.headers).get("authorization")
      urls.push(decodeURIComponent(input))
      authorizations.push(authorization)
      const json = (status: number, body: object) => Response.json(body, { status })
      if (authorization === "Bearer expired-key") return json(401, { error: { code: "unauthorized", message: "Log in or send a valid token" } })
      if (authorization === "Bearer broken-key") return json(500, { error: { code: "internal", message: "Something went wrong" } })
      return json(200, { data: [{ title: authorization === "Bearer good-key" ? "A draft" : "A published article" }] })
    })
  })
  afterEach(() => vi.unstubAllGlobals())

  const titles = (key: string | undefined) => read(key, (client) => client.news.find().then((news) => news.map((item) => item.title)))

  it("reads published content without a key", async () => {
    expect(await titles(undefined)).toEqual(["A published article"])
    expect(authorizations).toEqual(["Bearer site-token"])
    expect(urls[0]).not.toContain("draft")
  })

  it("reads drafts with a good key", async () => {
    expect(await titles("good-key")).toEqual(["A draft"])
    expect(authorizations).toEqual(["Bearer good-key"])
    expect(urls[0]).toContain('"stage":"draft"')
  })

  it("shows the published page when the preview key is wrong or expired", async () => {
    expect(await titles("expired-key")).toEqual(["A published article"])
    expect(authorizations).toEqual(["Bearer expired-key", "Bearer site-token"])
    expect(urls[1]).not.toContain("draft")
  })

  it("doesn't hide other errors", async () => {
    await expect(titles("broken-key")).rejects.toMatchObject({ status: 500 })
  })
})

describe("proxy", () => {
  const rewritten = (address: string) =>
    proxy(new NextRequest(address)).headers.get("x-middleware-rewrite")

  it("sends a page with a preview key to the page that is never cached", () => {
    expect(rewritten("http://localhost:3000/news/a?powcket-preview=key_1")).toBe("http://localhost:3000/preview/key_1/news/a")
    expect(rewritten("http://localhost:3000/?powcket-preview=key_1")).toBe("http://localhost:3000/preview/key_1")
  })

  it("keeps the rest of the query", () => {
    expect(rewritten("http://localhost:3000/whitepapers/guide?page=2&powcket-preview=key_1")).toBe(
      "http://localhost:3000/preview/key_1/whitepapers/guide?page=2",
    )
  })

  it("only looks at pages, not at the API or Next's files", () => {
    const { source } = config.matcher[0]!
    const matches = (path: string) => new RegExp(`^${source}$`).test(path)
    expect([matches("/"), matches("/news/a"), matches("/apiary"), matches("/api/revalidate"), matches("/_next/static/a.js")]).toEqual([
      true,
      true,
      true,
      false,
      false,
    ])
  })

  it("leaves other requests alone", () => {
    expect(rewritten("http://localhost:3000/news/a")).toBeNull()
    expect(rewritten("http://localhost:3000/news/a?powcket-preview=")).toBeNull()
  })
})
