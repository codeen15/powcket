import { mkdtemp, rm } from "node:fs/promises"
import { request } from "node:http"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { SchemaError } from "@powcket/schema/validate"
import { afterEach, expect, test, vi } from "vitest"
import { createApp } from "../src/api/app.ts"
import type { Store } from "../src/content/store.ts"
import { openDatabase, type Db } from "../src/db/open.ts"
import { MigrationError, startServer, type RunningServer } from "../src/index.ts"
import { openContentApp } from "./access.ts"
import { blogSchema } from "./fixtures.ts"

const cleanUps: (() => Promise<unknown>)[] = []
afterEach(async () => {
  for (const cleanUp of cleanUps.splice(0).reverse()) await cleanUp()
})

async function setUp(wrap: (store: Store) => Store = (store) => store) {
  const db: Db = openDatabase(":memory:")
  cleanUps.push(() => db.close())
  const { store, tokens, options } = await openContentApp(db, blogSchema)
  const app = createApp({ ...options, store: wrap(store) })
  const call = async (method: string, path: string, body?: unknown, type: string | null = "application/json") => {
    const headers: Record<string, string> = { authorization: `Bearer ${tokens.write}` }
    if (type) headers["content-type"] = type
    const text = body === undefined || typeof body === "string" ? body : JSON.stringify(body)
    const response = await app.request(`/api/${path}`, { method, headers, body: text })
    return { status: response.status, body: (await response.json()) as any }
  }
  return { call, store }
}
/** Headers for a server that was just started. */
async function writeHeaders({ auth }: RunningServer) {
  const { secret } = await auth.createToken({ name: "test", scope: "write" })
  return { "content-type": "application/json", authorization: `Bearer ${secret}` }
}
const q = (query: unknown) => `q=${encodeURIComponent(JSON.stringify(query))}`

test("runs a whole entry's life over HTTP", async () => {
  const { call } = await setUp()
  expect(await call("GET", "health")).toEqual({ status: 200, body: { data: "ok" } })
  const created = await call("POST", "content/posts", { title: "Hi" })
  expect(created).toMatchObject({ status: 201, body: { data: { title: "Hi", slug: "hi" } } })
  const id = created.body.data.id
  expect((await call("GET", "content/posts")).body).toEqual({ data: [] })
  expect(await call("POST", `content/posts/${id}/publish`)).toMatchObject({ status: 200, body: { data: { title: "Hi" } } })
  expect((await call("GET", `content/posts?${q({ where: { title: "Hi" } })}`)).body.data).toHaveLength(1)
  expect((await call("GET", `content/posts/count?${q({ where: { title: "Hi" } })}`)).body).toEqual({ data: 1 })
  expect((await call("POST", "content/posts/query", { where: { title: "No" } })).body).toEqual({ data: [] })
  expect((await call("POST", "content/posts/query/count", {})).body).toEqual({ data: 1 })
  expect((await call("PATCH", `content/posts/${id}`, { title: "Yo" })).body.data.title).toBe("Yo")
  expect((await call("POST", `content/posts/${id}/unpublish`)).body.data.publishedAt).toBeNull()
  expect(await call("DELETE", `content/posts/${id}`)).toEqual({ status: 200, body: { data: null } })
  expect((await call("GET", `content/posts/count?${q({ stage: "draft" })}`)).body).toEqual({ data: 0 })
})

test("singleton routes work, and keep collections and singletons apart", async () => {
  const { call, store } = await setUp()
  expect(await call("GET", "singletons/siteSettings")).toEqual({ status: 200, body: { data: null } })
  expect((await call("PATCH", "singletons/siteSettings", { name: "Bakery" })).body.data.name).toBe("Bakery")
  expect((await call("POST", "singletons/siteSettings/publish")).status).toBe(200)
  expect((await call("GET", "singletons/siteSettings")).body.data.name).toBe("Bakery")
  expect((await call("POST", "singletons/siteSettings/unpublish")).status).toBe(200)
  const post = await store.create("posts", { title: "Hi" })
  for (const [method, path] of [
    ["GET", "singletons/posts"],
    ["PATCH", "singletons/posts"],
    ["POST", "singletons/posts/publish"],
    ["GET", "content/siteSettings"],
    ["POST", "content/siteSettings/singleton/publish"],
    ["DELETE", "content/siteSettings/singleton"],
    ["POST", `content/nope/${post.id}/publish`],
  ] as const)
    expect([path, (await call(method, path, method === "GET" ? undefined : {})).status]).toEqual([path, 404])
})

test("unknown names and routes are not_found", async () => {
  const { call } = await setUp()
  for (const path of ["content/nope", "content/__proto__", "content/constructor", "nope", "content/posts/x/y/z"]) {
    const { status, body } = await call("GET", path)
    expect([path, status, body.error.code]).toEqual([path, 404, "not_found"])
  }
  expect((await call("PATCH", "content/posts/%00", {})).status).toBe(404)
})

test("describes mistakes with a code, a message and the fields", async () => {
  const { call } = await setUp()
  expect(await call("POST", "content/posts", { titel: "x" })).toEqual({
    status: 422,
    body: {
      error: { code: "invalid", message: expect.any(String), issues: [{ path: "titel", message: expect.any(String) }] },
    },
  })
  await call("POST", "content/posts", { slug: "x" })
  expect(await call("POST", "content/posts", { slug: "x" })).toMatchObject({
    status: 409,
    body: { error: { code: "conflict", issues: [{ path: "slug" }] } },
  })
  expect(await call("GET", `content/posts?${q({ limit: 0 })}`)).toMatchObject({
    status: 400,
    body: { error: { code: "bad_query", issues: [{ path: "limit" }] } },
  })
})

test("malformed JSON is bad_query", async () => {
  const { call } = await setUp()
  for (const result of [
    await call("GET", "content/posts?q=%7Bnope"),
    await call("POST", "content/posts", "{nope"),
    await call("POST", "content/posts", ""),
    await call("POST", "content/posts/query", "{nope"),
  ])
    expect([result.status, result.body.error.code]).toEqual([400, "bad_query"])
})

test("only accepts JSON, so other websites can't post through a visitor's browser", async () => {
  const { call, store } = await setUp()
  const { id } = await store.create("posts", { title: "Hi" })
  for (const type of ["text/plain", "application/x-www-form-urlencoded", null])
    for (const path of ["content/posts", `content/posts/${id}/publish`, "content/posts/query"]) {
      const { status, body } = await call("POST", path, "{}", type)
      expect([type, path, status, body.error.code]).toEqual([type, path, 415, "unsupported_media"])
    }
  expect(await store.count("posts", { stage: "draft" })).toBe(1)
  expect(await store.count("posts", {})).toBe(0)
  expect((await call("POST", "content/posts", "{}", "application/json; charset=utf-8")).status).toBe(201)
})

test("a body over 5 MB is too_large", async () => {
  const { call } = await setUp()
  const { status, body } = await call("POST", "content/posts", { title: "x".repeat(5 * 1024 * 1024) })
  expect([status, body.error.code]).toEqual([413, "too_large"])
})

test("unexpected errors are logged, and don't reveal details", async () => {
  const log = vi.spyOn(console, "error").mockImplementation(() => {})
  const { call } = await setUp((store) => ({ ...store, find: () => Promise.reject(new Error("secret detail")) }))
  const { status, body } = await call("GET", "content/posts")
  expect([status, body.error.code]).toEqual([500, "internal"])
  expect(JSON.stringify(body)).not.toContain("secret")
  expect(log).toHaveBeenCalledOnce()
  log.mockRestore()
})

test("startServer serves over a real port, keeps its data, and stops", async () => {
  const folder = await mkdtemp(join(tmpdir(), "powcket-"))
  cleanUps.push(() => rm(folder, { recursive: true }))
  const options = { schema: blogSchema, databaseUrl: join(folder, "data.db"), port: 0 }
  const first = await startServer(options)
  expect(first.url).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/)
  const headers = await writeHeaders(first)
  const created = await fetch(`${first.url}/api/content/posts`, { method: "POST", headers, body: '{"title":"Hi"}' })
  expect(created.status).toBe(201)
  await first.close()
  await expect(fetch(`${first.url}/api/health`)).rejects.toThrow()

  const second = await startServer(options)
  const found = await fetch(`${second.url}/api/content/posts/count?${q({ stage: "draft" })}`, { headers })
  expect(await found.json()).toEqual({ data: 1 })
  await second.close()
})

test("startServer applies a changed schema to existing content", async () => {
  const folder = await mkdtemp(join(tmpdir(), "powcket-"))
  cleanUps.push(() => rm(folder, { recursive: true }))
  const options = { databaseUrl: join(folder, "data.db"), port: 0 }
  const field = { id: "f_name", type: "text" } as const
  const first = await startServer({ ...options, schema: { collections: { cats: { id: "c_cats", fields: { name: field } } } } })
  const headers = await writeHeaders(first)
  await fetch(`${first.url}/api/content/cats`, { method: "POST", headers, body: '{"name":"Tom"}' })
  await first.close()

  const second = await startServer({ ...options, schema: { collections: { pets: { id: "c_cats", fields: { called: field } } } } })
  const found = await fetch(`${second.url}/api/content/pets?${q({ stage: "draft" })}`, { headers })
  expect(((await found.json()) as any).data).toMatchObject([{ called: "Tom" }])
  await second.close()
  const losing = startServer({ ...options, schema: { collections: {} } })
  await expect(losing).rejects.toThrow(MigrationError)
})

test("reload serves the new schema, and keeps the old one when it fails", async () => {
  const name = { id: "f_name", type: "text" } as const
  const cats = { id: "c_cats", fields: { name } }
  const server = await startServer({ schema: { collections: { cats } }, databaseUrl: ":memory:", port: 0 })
  cleanUps.push(() => server.close())
  const headers = await writeHeaders(server)
  const create = async (collection: string, data: object) => {
    const body = JSON.stringify(data)
    return (await fetch(`${server.url}/api/content/${collection}`, { method: "POST", headers, body })).status
  }
  expect(await create("cats", { name: "Tom" })).toBe(201)
  expect(await create("cats", { age: 3 })).toBe(422)

  const age = { id: "f_age", type: "number" } as const
  const plan = await server.reload({ collections: { cats: { ...cats, fields: { name, age } } } })
  expect(plan.changes).toHaveLength(1)
  expect(await create("cats", { name: "Kit", age: 3 })).toBe(201)

  await expect(server.reload({ collections: {} })).rejects.toThrow(MigrationError)
  await expect(server.reload({} as any)).rejects.toThrow(SchemaError)
  expect(await create("cats", { age: 4 })).toBe(201)
  await server.reload({ collections: {} }, { allowDestructive: true })
  expect(await create("cats", { age: 4 })).toBe(404)
})

test("startServer refuses to listen beyond this computer", async () => {
  const start = (host: string) => startServer({ schema: blogSchema, databaseUrl: ":memory:", port: 0, host })
  for (const host of ["0.0.0.0", "::", "192.168.1.5"]) await expect(start(host)).rejects.toThrow(/authentication/)
  const server = await start("localhost")
  expect((await fetch(`${server.url}/api/health`)).status).toBe(200)
  await server.close()
})

test("startServer refuses requests addressed to another host", async () => {
  const server = await startServer({ schema: blogSchema, databaseUrl: ":memory:", port: 0 })
  cleanUps.push(() => server.close())
  const statusFor = (host: string) =>
    new Promise((resolve, reject) => {
      const options = { headers: { host }, agent: false }
      request(`${server.url}/api/health`, options, (response) => resolve(response.resume().statusCode))
        .on("error", reject)
        .end()
    })
  expect(await statusFor("evil.example")).toBe(403)
  expect(await statusFor("evil.example:4400")).toBe(403)
  for (const host of ["localhost:4400", "127.0.0.1", "[::1]:4400"]) expect([host, await statusFor(host)]).toEqual([host, 200])
})

test("startServer fails clearly when the port is taken or the schema is wrong", async () => {
  const server = await startServer({ schema: blogSchema, databaseUrl: ":memory:", port: 0 })
  cleanUps.push(() => server.close())
  const port = Number(new URL(server.url).port)
  await expect(startServer({ schema: blogSchema, databaseUrl: ":memory:", port })).rejects.toThrow(/EADDRINUSE/)
  const schema = { collections: { posts: { fields: {} } } }
  await expect(startServer({ schema, databaseUrl: ":memory:", port: 0 })).rejects.toThrow(/collections\.posts\.id/)
})
