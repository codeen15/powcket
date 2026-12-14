import { afterAll, beforeAll, expect, test } from "vitest"
import type { Permission } from "../src/auth/permissions.ts"
import { openDatabase, type Db } from "../src/db/open.ts"
import { openApp, send, type Call, type TestApp } from "./access.ts"
import { blogSchema } from "./fixtures.ts"

let db: Db
let shared: TestApp
beforeAll(async () => {
  db = openDatabase(":memory:")
  shared = await openApp(db, blogSchema)
})
afterAll(() => db.close())

/** Every route with what it needs, and a request that changes nothing the other tests rely on. */
const routes: [method: string, path: string, needs: Permission | "open", sample: string, body?: unknown][] = [
  ["GET", "/api/health", "open", "health"],
  ["GET", "/api/auth", "open", "auth"],
  ["POST", "/api/auth/join", "open", "auth/join", {}],
  ["POST", "/api/auth/login", "open", "auth/login", {}],
  ["POST", "/api/auth/logout", "open", "auth/logout"],
  ["PATCH", "/api/auth/me", "account", "auth/me", {}],
  ["GET", "/api/users", "manage", "users"],
  ["PATCH", "/api/users/:id", "manage", "users/none", { role: "editor" }],
  ["DELETE", "/api/users/:id", "manage", "users/none"],
  ["GET", "/api/invites", "manage", "invites"],
  ["POST", "/api/invites", "manage", "invites", { role: "editor" }],
  ["DELETE", "/api/invites/:id", "manage", "invites/none"],
  ["GET", "/api/tokens", "manage", "tokens"],
  ["POST", "/api/tokens", "manage", "tokens", { name: "x", scope: "read" }],
  ["DELETE", "/api/tokens/:id", "manage", "tokens/none"],
  ["GET", "/api/schema", "read", "schema"],
  ["GET", "/api/schema/revisions", "drafts", "schema/revisions"],
  ["GET", "/api/schema/state", "schema", "schema/state"],
  ["POST", "/api/schema/check", "schema", "schema/check", {}],
  ["PUT", "/api/schema", "schema", "schema", {}],
  ["POST", "/api/schema/lock", "schema", "schema/lock"],
  ["POST", "/api/schema/unlock", "schema", "schema/unlock"],
  ["GET", "/api/content/:name", "content", "content/posts"],
  ["GET", "/api/content/:name/count", "content", "content/posts/count"],
  ["POST", "/api/content/:name/query", "content", "content/posts/query", {}],
  ["POST", "/api/content/:name/query/count", "content", "content/posts/query/count", {}],
  ["POST", "/api/content/:name", "write", "content/posts", {}],
  ["PATCH", "/api/content/:name/:id", "write", "content/posts/none", {}],
  ["PATCH", "/api/content/:name/:id", "write", "content/posts/none", { title: "x", version: 1 }],
  ["DELETE", "/api/content/:name/:id", "write", "content/posts/none"],
  ["POST", "/api/content/:name/:id/publish", "write", "content/posts/none/publish"],
  ["POST", "/api/content/:name/:id/publish", "write", "content/posts/none/publish", { version: 1 }],
  ["POST", "/api/content/:name/:id/unpublish", "write", "content/posts/none/unpublish"],
  ["GET", "/api/files", "drafts", "files"],
  ["GET", "/api/files/:id", "drafts", "files/none"],
  ["POST", "/api/files", "write", "files?name=a.txt", {}],
  ["PATCH", "/api/files/:id", "write", "files/none", { alt: "x" }],
  ["PUT", "/api/files/:id/thumbnail", "write", "files/none/thumbnail", {}],
  ["DELETE", "/api/files/:id", "write", "files/none"],
  ["GET", "/api/settings/files", "manage", "settings/files"],
  ["PUT", "/api/settings/files", "manage", "settings/files", {}],
  ["GET", "/api/settings/preview", "manage", "settings/preview"],
  ["PUT", "/api/settings/preview", "manage", "settings/preview", {}],
  ["GET", "/api/webhooks", "manage", "webhooks"],
  ["POST", "/api/webhooks", "manage", "webhooks", {}],
  ["PATCH", "/api/webhooks/:id", "manage", "webhooks/none", {}],
  ["DELETE", "/api/webhooks/:id", "manage", "webhooks/none"],
  ["POST", "/api/webhooks/:id/secret", "manage", "webhooks/none/secret"],
  ["POST", "/api/webhooks/:id/test", "manage", "webhooks/none/test"],
  ["POST", "/api/webhooks/:id/retry", "manage", "webhooks/none/retry"],
  ["GET", "/api/releases", "drafts", "releases"],
  ["POST", "/api/releases", "write", "releases", {}],
  ["GET", "/api/releases/entries/:type", "drafts", "releases/entries/posts"],
  ["GET", "/api/releases/:id", "drafts", "releases/none"],
  ["PATCH", "/api/releases/:id", "write", "releases/none", { name: "x" }],
  ["DELETE", "/api/releases/:id", "write", "releases/none"],
  ["PUT", "/api/releases/:id/items", "write", "releases/none/items", {}],
  ["DELETE", "/api/releases/:id/items/:type/:entryId?", "write", "releases/none/items/posts/none"],
  ["POST", "/api/releases/:id/publish", "write", "releases/none/publish"],
  ["POST", "/api/releases/:id/schedule", "write", "releases/none/schedule", {}],
  ["POST", "/api/releases/:id/unschedule", "write", "releases/none/unschedule"],
  ["POST", "/api/preview", "account", "preview", {}],
  ["GET", "/api/singletons/:name", "content", "singletons/siteSettings"],
  ["PATCH", "/api/singletons/:name", "write", "singletons/siteSettings", {}],
  ["POST", "/api/singletons/:name/publish", "write", "singletons/siteSettings/publish"],
  ["POST", "/api/singletons/:name/unpublish", "write", "singletons/siteSettings/unpublish"],
]

const ALLOWED: Record<Permission, string[]> = {
  read: ["read", "drafts", "write", "editor", "owner"],
  drafts: ["drafts", "write", "editor", "owner"],
  content: ["read", "drafts", "write", "preview", "editor", "owner"],
  contentDrafts: ["drafts", "write", "preview", "editor", "owner"],
  write: ["write", "editor", "owner"],
  account: ["editor", "owner"],
  manage: ["owner"],
  schema: ["owner"],
}

function callers({ tokens, cookies, preview }: TestApp): Record<string, Call> {
  return {
    nobody: {},
    read: { token: tokens.read },
    drafts: { token: tokens.drafts },
    write: { token: tokens.write },
    preview: { token: preview },
    editor: { cookie: cookies.editor },
    owner: { cookie: cookies.owner },
  }
}

test("every route is in the permission table", () => {
  // The admin's files and the redirect to them are public. Everything else in the API needs a permission.
  const registered = shared.current().routes.filter((route) => route.method !== "ALL" && route.path.startsWith("/api/"))
  const names = new Set(registered.map((route) => `${route.method} ${route.path}`))
  // A route may be in the table more than once, with different bodies.
  expect([...names].sort()).toEqual([...new Set(routes.map(([method, path]) => `${method} ${path}`))].sort())
})

test.each(routes.filter((route) => route[2] !== "open"))(
  "%s %s answers each kind of access correctly (%s)",
  async (method, _path, needs, sample, body) => {
    for (const [name, call] of Object.entries(callers(shared))) {
      const { status, body: answer } = await send(shared.app, method, sample, { ...call, body })
      const allowed = ALLOWED[needs as Permission].includes(name)
      if (allowed) expect([name, [200, 201, 404, 411, 422].includes(status), status]).toEqual([name, true, status])
      else if (name === "nobody") expect([name, status, answer.error.code]).toEqual([name, 401, "unauthorized"])
      else expect([name, status, answer.error.code]).toEqual([name, 403, "forbidden"])
    }
  },
)

test("open routes answer everyone", async () => {
  const own = openDatabase(":memory:")
  const opened = await openApp(own, blogSchema) // logging out ends these sessions
  for (const [method, , , sample, body] of routes.filter((route) => route[2] === "open"))
    for (const [name, call] of Object.entries(callers(opened))) {
      const { status } = await send(opened.app, method, sample, { ...call, body })
      expect([sample, name, [200, 422].includes(status), status]).toEqual([sample, name, true, status])
    }
  await own.close()
})

test("a read token can't reach drafts", async () => {
  const { app, store, tokens, preview } = shared
  await store.create("posts", { title: "Unfinished" })
  await store.updateSingleton("siteSettings", { name: "Unfinished" })
  for (const stage of ["draft", "Draft", null, ["draft"], 1]) {
    const q = `q=${encodeURIComponent(JSON.stringify({ stage }))}`
    const requests: [string, string, unknown?][] = [
      ["GET", `content/posts?${q}`],
      ["GET", `content/posts/count?${q}`],
      ["POST", "content/posts/query", { stage }],
      ["POST", "content/posts/query/count", { stage }],
      ["GET", `singletons/siteSettings?${q}`],
      ["GET", `content/nope?${q}`],
    ]
    for (const [method, path, body] of requests) {
      const { status, text } = await send(app, method, path, { body, token: tokens.read })
      expect([path, status]).toEqual([path, 403])
      expect(text).not.toContain("Unfinished")
      if (stage === "draft" && !path.includes("nope"))
        for (const token of [tokens.drafts, preview]) expect((await send(app, method, path, { body, token })).status).toBe(200)
    }
  }
})

test("published reads never include a draft's values, also through include and where", async () => {
  const { app, store, tokens } = shared
  const ann = await store.create("authors", { name: "Ann" })
  const hidden = await store.create("authors", { name: "Secret author" })
  await store.publish("authors", ann.id)
  const post = await store.create("posts", { title: "Public", author: ann.id })
  await store.publish("posts", post.id)
  await store.update("posts", post.id, { title: "Secret title" })
  await store.update("authors", ann.id, { name: "Secret name" })
  const other = await store.create("posts", { title: "Public too", author: hidden.id })
  await store.publish("posts", other.id)

  const find = async (query: object) =>
    (await send(app, "POST", "content/posts/query", { body: query, token: tokens.read })).body.data
  const found = await find({ include: { author: true }, orderBy: { title: "asc" } })
  expect(found).toMatchObject([
    { title: "Public", author: { name: "Ann" } },
    { title: "Public too", author: null },
  ])
  expect(JSON.stringify(found)).not.toContain("Secret")
  for (const where of [{ title: "Secret title" }, { author: { name: { startsWith: "Secret" } } }])
    expect(await find({ where })).toEqual([])
})

test("without credentials, existing and unknown names give the same 401", async () => {
  const answer = async (method: string, path: string, body?: unknown) => {
    const { status, text } = await send(shared.app, method, path, { body })
    return `${status} ${text}`
  }
  const expected = await answer("GET", "content/posts")
  expect(expected).toMatch(/^401 /)
  for (const path of ["content/nope", "content/siteSettings", "singletons/nope", "nope", "content/a/b/c/d", "content/posts?q=%7Bnope"])
    expect([path, await answer("GET", path)]).toEqual([path, expected])
  for (const path of ["content/posts", "content/nope", "content/nope/query", "nope"])
    expect([path, await answer("POST", path, { titel: "x" })]).toEqual([path, expected])
})

test("a wrong token is refused even with a valid cookie", async () => {
  const { app, cookies } = shared
  for (const authorization of ["Bearer wrong", "Bearer", "", "Basic YTpi"]) {
    const { status } = await send(app, "GET", "users", { cookie: cookies.owner, headers: { authorization } })
    expect([authorization, status]).toEqual([authorization, 401])
  }
  expect((await send(app, "GET", "users", { cookie: cookies.owner })).status).toBe(200)
  expect((await send(app, "GET", "users", { cookie: "powcket_session=wrong" })).status).toBe(401)
})
