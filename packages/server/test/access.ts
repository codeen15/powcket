import type { SchemaDef } from "@powcket/schema"
import { parseSchema, type ParsedSchema } from "@powcket/schema/validate"
import { Hono } from "hono"
import { createApp, type AppOptions } from "../src/api/app.ts"
import { createAuth, type Auth } from "../src/auth/auth.ts"
import { createLimiter } from "../src/auth/limiter.ts"
import type { Role, Scope } from "../src/auth/permissions.ts"
import { createAuthTables } from "../src/auth/tables.ts"
import { createStore, type Store } from "../src/content/store.ts"
import { openDatabase, type Db } from "../src/db/open.ts"
import { createFiles, type Files } from "../src/files/files.ts"
import { openStorage } from "../src/files/storage.ts"
import { applySchema } from "../src/migrate/apply.ts"
import { createReleases } from "../src/releases/releases.ts"
import { createSchemaControl } from "../src/schema-control.ts"
import { createSender } from "../src/webhooks/sender.ts"
import { createWebhooks } from "../src/webhooks/webhooks.ts"

export const PASSWORD = "correct horse"

export type ContentApp = {
  /** Passes each request to the current app, which a schema save replaces. */
  app: Hono
  current(): Hono
  auth: Auth
  store: Store
  files: Files
  tokens: Record<Scope, string>
  options: AppOptions
}
export type TestApp = ContentApp & {
  cookies: Record<Role, string>
  /** A preview key made by the editor. */
  preview: string
}

/** The content of one schema, as a server makes it. */
function contentOf(db: Db, schema: ParsedSchema) {
  const store: Store = createStore(db, schema, { leaveRelease: (trx, entity, id) => releases.leave(trx, entity, id) })
  const releases = createReleases(db, schema, store)
  return { schema, store, releases }
}

/** The API on an empty database, with a token for every scope. `options` can be changed to make another app. */
export async function openContentApp(db: Db, def: SchemaDef): Promise<ContentApp> {
  await applySchema(db, def, { source: "file" })
  await createAuthTables(db)
  const content = contentOf(db, parseSchema(def))
  const auth = createAuth(db)
  // In a temporary folder that is only made when a test stores something.
  const files = createFiles(db, openStorage(undefined, ":memory:"), 50 * 1024 * 1024)
  // Sends nothing by itself.
  const sender = createSender(db, { localOnly: false, pauseMs: 2 ** 30, pollMs: 2 ** 30 })
  let served = def
  let current: Hono
  const options: AppOptions = {
    db,
    ...content,
    def,
    auth,
    files,
    webhooks: createWebhooks(db, sender, { localOnly: false }),
    limiter: createLimiter(db),
    schemaControl: createSchemaControl({
      db,
      auth,
      current: () => served,
      switchTo(next) {
        current = createApp({ ...options, ...contentOf(db, parseSchema(next)), def: next })
        served = next
      },
    }),
  }
  current = createApp(options)
  const app = new Hono()
  app.all("*", (c) => current.fetch(c.req.raw, c.env))
  const token = async (scope: Scope) => (await auth.createToken({ name: scope, scope })).secret
  const tokens = { read: await token("read"), drafts: await token("drafts"), write: await token("write") }
  return { app, current: () => current, auth, store: content.store, files, tokens, options }
}

/** Adds accounts for owner@example.com and editor@example.com, who are both logged in. */
export async function openApp(db: Db, def: SchemaDef): Promise<TestApp> {
  const opened = await openContentApp(db, def)
  const { auth } = opened
  const join = async (code: string, role: Role) => {
    const { session } = await auth.join({ code, email: `${role}@example.com`, name: role, password: PASSWORD })
    return `powcket_session=${session}`
  }
  const owner = await join((await auth.createSetupCode())!, "owner")
  const editor = await join((await auth.createInvite("editor")).code, "editor")
  const { id } = (await auth.listUsers()).find((user) => user.role === "editor")!
  return { ...opened, cookies: { owner, editor }, preview: await auth.createPreviewKey(id) }
}

export type Call = {
  body?: unknown
  /** Sent as it is, instead of `body`. */
  raw?: Uint8Array<ArrayBuffer>
  token?: string | undefined
  cookie?: string | undefined
  /** Cookies come with the server's own origin unless another one is given. Null leaves it out. */
  origin?: string | null
  headers?: Record<string, string>
  /** The address the connection comes from. */
  from?: string
}

/** Sends a request straight to an app. */
export async function send(app: Hono, method: string, path: string, call: Call = {}) {
  const { body, token, cookie, from, origin = cookie ? "http://localhost" : null } = call
  const headers: Record<string, string> = { "content-type": "application/json", ...call.headers }
  if (token !== undefined) headers.authorization = `Bearer ${token}`
  if (cookie !== undefined) headers.cookie = cookie
  if (origin !== null) headers.origin = origin
  const init: RequestInit = { method, headers }
  if (body !== undefined) init.body = JSON.stringify(body)
  if (call.raw !== undefined) {
    init.body = call.raw
    headers["content-type"] = call.headers?.["content-type"] ?? "application/octet-stream"
    headers["content-length"] = call.headers?.["content-length"] ?? String(call.raw.byteLength)
  }
  const env = from === undefined ? {} : { incoming: { socket: { remoteAddress: from } } }
  const response = await app.request(`http://localhost/api/${path}`, init, env)
  const text = await response.text()
  const answer: any = text === "" ? undefined : JSON.parse(text)
  return { status: response.status, headers: response.headers, text, body: answer }
}

/** The cookie to send back after an answer that sets one. */
export const cookieFrom = (headers: Headers): string => headers.get("set-cookie")!.split(";")[0]!

/** Makes a token the way `powcket token` does, next to a server that is already running. */
export async function tokenFor(databaseUrl: string, scope: Scope = "write"): Promise<string> {
  const db = openDatabase(databaseUrl)
  try {
    return (await createAuth(db).createToken({ name: "test", scope })).secret
  } finally {
    await db.close()
  }
}
