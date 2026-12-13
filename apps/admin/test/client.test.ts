import { afterEach, expect, it, vi } from "vitest"
import { ApiFailure, api, onUnauthorized } from "../src/api/client.ts"
import { mockFetch } from "./fetch.ts"

afterEach(() => {
  vi.unstubAllGlobals()
  onUnauthorized(null)
})

it("returns the data of an answer", async () => {
  mockFetch({ "GET /api/schema": { data: { collections: {} } } })
  expect(await api("GET", "/api/schema")).toEqual({ collections: {} })
})

it("turns a stale answer into an ApiFailure with its extra fields", async () => {
  mockFetch({
    "PATCH /api/content/posts/1": {
      status: 409,
      error: { code: "stale", message: "Someone saved first", issues: [], version: 3, updatedBy: { kind: "user", name: "Ada" } },
    },
  })
  const failure = await api("PATCH", "/api/content/posts/1", { version: 2 }).catch((e: unknown) => e)
  expect(failure).toBeInstanceOf(ApiFailure)
  const { code, status, message, issues, extra } = failure as ApiFailure
  expect([code, status, message, issues]).toEqual(["stale", 409, "Someone saved first", []])
  expect(extra.version).toBe(3)
  expect(extra.updatedBy).toEqual({ kind: "user", name: "Ada" })
})

it("keeps the issues of an invalid answer", async () => {
  mockFetch({
    "POST /api/content/posts": {
      status: 422,
      error: { code: "invalid", message: "Check the title", issues: [{ path: "title", message: "is required" }] },
    },
  })
  const failure = (await api("POST", "/api/content/posts", {}).catch((e: unknown) => e)) as ApiFailure
  expect(failure.issues).toEqual([{ path: "title", message: "is required" }])
})

it("calls the unauthorized handler on 401 but not on 403", async () => {
  const handler = vi.fn()
  onUnauthorized(handler)
  mockFetch({
    "GET /api/a": { status: 401, error: { code: "unauthorized", message: "Log in first", issues: [] } },
    "GET /api/b": { status: 403, error: { code: "forbidden", message: "Not allowed", issues: [] } },
  })
  await expect(api("GET", "/api/b")).rejects.toMatchObject({ code: "forbidden" })
  expect(handler).not.toHaveBeenCalled()
  await expect(api("GET", "/api/a")).rejects.toMatchObject({ code: "unauthorized" })
  expect(handler).toHaveBeenCalledOnce()
})

it("sends JSON on writes and nothing extra on reads", async () => {
  const mock = mockFetch({
    "GET /api/auth": { data: null },
    "POST /api/auth/logout": { data: null },
    "PATCH /api/content/posts/1": { data: null },
  })
  await api("GET", "/api/auth")
  await api("POST", "/api/auth/logout")
  await api("PATCH", "/api/content/posts/1", { title: "Hi", version: 1 })
  const [read, logout, patch] = mock.mock.calls.map(([, init]) => init as RequestInit)
  expect(new Headers(read?.headers).has("content-type")).toBe(false)
  expect(new Headers(logout?.headers).get("content-type")).toBe("application/json")
  expect(logout?.body).toBe("{}")
  expect(new Headers(patch?.headers).get("content-type")).toBe("application/json")
  expect(JSON.parse(patch?.body as string)).toEqual({ title: "Hi", version: 1 })
})

it("reports a server that cannot be reached, and an answer that is not JSON", async () => {
  vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("Failed to fetch")))
  await expect(api("GET", "/api/auth")).rejects.toMatchObject({ code: "network", status: 0 })
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("<html>Bad gateway</html>", { status: 502 })))
  await expect(api("GET", "/api/auth")).rejects.toMatchObject({ code: "unexpected", status: 502 })
})

it("sends a keepalive request the usual way when the browser refuses it", async () => {
  const mock = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
    if (init?.keepalive) throw new TypeError("Failed to fetch: keepalive body too large")
    return new Response(JSON.stringify({ data: { ok: true } }), { status: 200, headers: { "content-type": "application/json" } })
  })
  vi.stubGlobal("fetch", mock)
  await expect(api("PATCH", "/api/x", { big: true }, { keepalive: true })).resolves.toEqual({ ok: true })
  expect(mock).toHaveBeenCalledTimes(2)
  expect(mock.mock.calls[0]?.[1]?.keepalive).toBe(true)
  expect(mock.mock.calls[1]?.[1]?.keepalive).toBe(false)
})

it("does not send a request twice when it was not a keepalive request", async () => {
  const mock = vi.fn(async () => {
    throw new TypeError("Failed to fetch")
  })
  vi.stubGlobal("fetch", mock)
  await expect(api("GET", "/api/x")).rejects.toMatchObject({ code: "network" })
  expect(mock).toHaveBeenCalledTimes(1)
})
