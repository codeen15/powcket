import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import type { SchemaDef } from "@powcket/schema"
import { afterEach, describe, expect, test, vi } from "vitest"
import { createApp } from "../src/api/app.ts"
import { startServer, type RunningServer } from "../src/index.ts"
import { latestRevision } from "../src/migrate/revisions.ts"
import type { SchemaFileLink } from "../src/schema-control.ts"
import { createPostgresSchema } from "./databases.ts"
import { PASSWORD } from "./access.ts"

// Counts the apps a server builds, and can make the revision check fail.
const checks = vi.hoisted(() => ({ failing: false }))
vi.mock("../src/api/app.ts", async (original) => {
  const module = await original<typeof import("../src/api/app.ts")>()
  return { ...module, createApp: vi.fn(module.createApp) }
})
vi.mock("../src/migrate/revisions.ts", async (original) => {
  const module = await original<typeof import("../src/migrate/revisions.ts")>()
  return {
    ...module,
    latestRevision: vi.fn(async (...args: Parameters<typeof module.latestRevision>) => {
      if (checks.failing) throw new Error("the database went away")
      return module.latestRevision(...args)
    }),
  }
})

const start: SchemaDef = { collections: { posts: { id: "c_posts", fields: { title: { id: "f_title", type: "text" } } } } }
const withSummary: SchemaDef = {
  collections: {
    posts: { id: "c_posts", fields: { title: { id: "f_title", type: "text" }, summary: { id: "f_summary", type: "text" } } },
  },
}

const cleanUps: (() => Promise<unknown>)[] = []
afterEach(async () => {
  checks.failing = false
  vi.restoreAllMocks()
  for (const cleanUp of cleanUps.splice(0).reverse()) await cleanUp()
})

// Two servers can't share one PGlite database: it lives inside one process and `startServer` opens its
// database from an address, so PGlite is left out. Real Postgres runs when TEST_DATABASE_URL is set.
const databases: { name: string; skip: boolean; open(): Promise<string> }[] = [
  {
    name: "sqlite",
    skip: false,
    async open() {
      const folder = await mkdtemp(join(tmpdir(), "powcket-"))
      cleanUps.push(() => rm(folder, { recursive: true }))
      return join(folder, "data.db")
    },
  },
  {
    name: "postgres",
    skip: !process.env.TEST_DATABASE_URL,
    async open() {
      const { url, drop } = await createPostgresSchema(process.env.TEST_DATABASE_URL!)
      cleanUps.push(drop)
      return url
    },
  },
]

describe.each(databases)("following other copies ($name)", ({ skip, open }) => {
  const FOLLOW_MS = 50
  /** Starts a copy of the server. The first one creates the owner, whose session works on every copy. */
  async function copy(databaseUrl: string, options: { schemaFile?: SchemaFileLink } = {}) {
    const server = await startServer({ schema: start, databaseUrl, port: 0, followMs: FOLLOW_MS, ...options })
    cleanUps.push(() => server.close())
    return server
  }
  async function setUp() {
    const databaseUrl = await open()
    const a = await copy(databaseUrl)
    const { session } = await a.auth.join({ code: a.setupCode!, email: "owner@example.com", name: "Owner", password: PASSWORD })
    const cookie = `powcket_session=${session}`
    const as = async (server: RunningServer, method: string, path: string, body?: unknown) => {
      const headers = { "content-type": "application/json", cookie, origin: server.url }
      const response = await fetch(`${server.url}/api/${path}`, {
        method,
        headers,
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      })
      return { status: response.status, body: (await response.json()) as any }
    }
    /** Unlocks the schema on `server` and saves a new field through it. */
    const addSummary = async (server: RunningServer) => {
      expect((await as(server, "POST", "schema/unlock")).status).toBe(200)
      const { revision } = (await as(server, "GET", "schema/state")).body.data
      const saved = await as(server, "PUT", "schema", { schema: withSummary, base: revision, allowDestructive: false, losses: [] })
      expect(saved.status).toBe(200)
    }
    const fields = async (server: RunningServer) => Object.keys((await as(server, "GET", "schema")).body.data.collections.posts.fields)
    return { databaseUrl, a, as, addSummary, fields, copy: (options?: { schemaFile?: SchemaFileLink }) => copy(databaseUrl, options) }
  }

  test.skipIf(skip)("another copy picks up a live edit within the follow interval", async () => {
    const { a, copy, addSummary, fields } = await setUp()
    const b = await copy()
    expect(await fields(b)).toEqual(["title"])
    await addSummary(a)
    await vi.waitFor(async () => expect(await fields(b)).toEqual(["title", "summary"]), { timeout: 500, interval: 20 })
  })

  test.skipIf(skip)("both copies show the same lock", async () => {
    const { a, as, copy } = await setUp()
    const b = await copy()
    const locked = async (server: RunningServer) => (await as(server, "GET", "schema/state")).body.data.lock.locked
    expect([await locked(a), await locked(b)]).toEqual([true, true])
    await as(a, "POST", "schema/unlock")
    expect(await locked(b)).toBe(false)
    await as(b, "POST", "schema/lock")
    expect(await locked(a)).toBe(true)
  })

  test.skipIf(skip)("a request that started before the switch still finishes", async () => {
    const { a, as, copy, addSummary, fields } = await setUp()
    const b = await copy()
    // The body is held back, so the request is still being read while the switch happens.
    let body!: ReadableStreamDefaultController<Uint8Array>
    const stream = new ReadableStream<Uint8Array>({ start: (controller) => void (body = controller) })
    const text = new TextEncoder()
    const { secret } = await a.auth.createToken({ name: "test", scope: "write" })
    const headers = { "content-type": "application/json", authorization: `Bearer ${secret}` }
    const slow = fetch(`${b.url}/api/content/posts`, { method: "POST", headers, body: stream, duplex: "half" } as RequestInit)
    body.enqueue(text.encode('{"title":'))
    await new Promise((resolve) => setTimeout(resolve, 100))

    await addSummary(a)
    await vi.waitFor(async () => expect(await fields(b)).toContain("summary"), { timeout: 500, interval: 20 })
    body.enqueue(text.encode('"Held"}'))
    body.close()
    const answer = await slow
    expect(answer.status).toBe(201)
    expect(((await answer.json()) as any).data.title).toBe("Held")
  })

  test.skipIf(skip)("dev servers don't follow", async () => {
    const { a, copy, addSummary, fields } = await setUp()
    const file: SchemaFileLink = {
      path: "/project/powcket.schema.ts",
      exclusive: (work) => work(),
      appliedText: () => "",
      pendingText: () => null,
      wrote: () => {},
    }
    const dev = await copy({ schemaFile: file })
    const production = await copy()
    await addSummary(a)
    // The production copy shows that the revision was there to follow for many intervals.
    await vi.waitFor(async () => expect(await fields(production)).toContain("summary"), { timeout: 500, interval: 20 })
    await new Promise((resolve) => setTimeout(resolve, FOLLOW_MS * 6))
    expect(await fields(dev)).toEqual(["title"])
  })

  test.skipIf(skip)("a copy's own save doesn't make it build the schema again", async () => {
    const { a, addSummary, fields } = await setUp()
    const built = vi.mocked(createApp)
    const before = built.mock.calls.length
    await addSummary(a)
    expect(built.mock.calls.length).toBe(before + 1)
    await new Promise((resolve) => setTimeout(resolve, FOLLOW_MS * 6))
    expect(built.mock.calls.length).toBe(before + 1)
    expect(await fields(a)).toEqual(["title", "summary"])
  })

  test.skipIf(skip)("a failed check is logged once per copy, and following carries on after it", async () => {
    const { a, copy, addSummary, fields } = await setUp()
    const b = await copy()
    // Each copy logs for itself, so two copies log twice.
    const log = vi.spyOn(console, "error").mockImplementation(() => {})
    const checkCount = () => vi.mocked(latestRevision).mock.calls.length
    checks.failing = true
    const first = checkCount()
    await vi.waitFor(() => expect(checkCount()).toBeGreaterThan(first + 6), { timeout: 2000, interval: 20 })
    expect(log).toHaveBeenCalledTimes(2)
    expect(log.mock.calls[0]![0]).toMatch(/Couldn't check for schema changes/)

    checks.failing = false
    await addSummary(a)
    await vi.waitFor(async () => expect(await fields(b)).toContain("summary"), { timeout: 500, interval: 20 })
    // A new failure after a success is logged again. Every copy has to have had a good check first.
    const good = checkCount()
    await vi.waitFor(() => expect(checkCount()).toBeGreaterThan(good + 6), { timeout: 2000, interval: 20 })
    checks.failing = true
    const second = checkCount()
    await vi.waitFor(() => expect(checkCount()).toBeGreaterThan(second + 6), { timeout: 2000, interval: 20 })
    expect(log).toHaveBeenCalledTimes(4)
  })
})
