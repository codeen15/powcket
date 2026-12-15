import { afterEach, expect, test } from "vitest"
import { createApp } from "../src/api/app.ts"
import { openDatabase } from "../src/db/open.ts"
import { cookieFrom, openApp, openContentApp, PASSWORD, send, type Call } from "./access.ts"
import { blogSchema } from "./fixtures.ts"

const cleanUps: (() => Promise<unknown>)[] = []
afterEach(async () => {
  for (const cleanUp of cleanUps.splice(0)) await cleanUp()
})
function emptyDb() {
  const db = openDatabase(":memory:")
  cleanUps.push(() => db.close())
  return db
}

const login = (email: string, password = PASSWORD): Call => ({ body: { email, password } })

test("set up, log in, invite an editor, and log out over HTTP", async () => {
  const { app, auth } = await openContentApp(emptyDb(), blogSchema)
  expect((await send(app, "GET", "auth")).body).toEqual({ data: { needsSetup: true, user: null } })
  const code = await auth.createSetupCode()
  const account = { email: "ann@example.com", name: "Ann", password: PASSWORD }
  const joined = await send(app, "POST", "auth/join", { body: { ...account, code } })
  expect([joined.status, joined.body.data]).toEqual([201, expect.objectContaining({ name: "Ann", role: "owner" })])
  expect(joined.headers.getSetCookie()).toEqual([
    expect.stringMatching(/^powcket_session=[\w-]{43}; Max-Age=2592000; Path=\/; HttpOnly; SameSite=Lax$/),
    expect.stringMatching(/^powcket_device=[\w-]{43}; Max-Age=31536000; Path=\/; HttpOnly; SameSite=Lax$/),
  ])
  const cookie = cookieFrom(joined.headers)
  expect((await send(app, "GET", "auth", { cookie })).body.data).toEqual({ needsSetup: false, user: joined.body.data })

  const invited = await send(app, "POST", "invites", { cookie, body: { role: "editor" } })
  expect([invited.status, invited.body.data.invite.role]).toEqual([201, "editor"])
  expect((await send(app, "GET", "invites", { cookie })).body.data).toEqual([invited.body.data.invite])
  const bob = { code: invited.body.data.code, email: "bob@example.com", name: "Bob", password: PASSWORD }
  expect((await send(app, "POST", "auth/join", { body: bob })).body.data.role).toBe("editor")
  expect((await send(app, "GET", "users", { cookie })).body.data).toHaveLength(2)

  expect(await send(app, "POST", "auth/login", login("bob@example.com", "wrong horse"))).toMatchObject({
    status: 401,
    body: { error: { code: "unauthorized" } },
  })
  const loggedIn = await send(app, "POST", "auth/login", login("bob@example.com"))
  expect([loggedIn.status, loggedIn.body.data.name]).toEqual([200, "Bob"])
  const bobs = cookieFrom(loggedIn.headers)
  expect((await send(app, "PATCH", "auth/me", { cookie: bobs, body: { name: "Robert" } })).body.data.name).toBe("Robert")
  expect((await send(app, "POST", "content/posts", { cookie: bobs, body: { title: "Hi" } })).status).toBe(201)
  const out = await send(app, "POST", "auth/logout", { cookie: bobs })
  expect([out.status, out.body]).toEqual([200, { data: null }])
  expect(out.headers.get("set-cookie")).toMatch(/^powcket_session=; Max-Age=0; Path=\//)
  expect((await send(app, "PATCH", "auth/me", { cookie: bobs, body: {} })).status).toBe(401)
})

test("tokens are made, listed and removed over HTTP", async () => {
  const { app, cookies } = await openApp(emptyDb(), blogSchema)
  const cookie = cookies.owner
  const made = await send(app, "POST", "tokens", { cookie, body: { name: "site", scope: "read" } })
  expect(made.status).toBe(201)
  const { token, secret } = made.body.data
  expect((await send(app, "GET", "content/posts", { token: secret })).status).toBe(200)
  const list = (await send(app, "GET", "tokens", { cookie })).body.data
  expect(list.map(({ name }: any) => name)).toContain("site")
  expect(await send(app, "DELETE", `tokens/${token.id}`, { cookie })).toMatchObject({ status: 200, body: { data: null } })
  expect((await send(app, "GET", "content/posts", { token: secret })).status).toBe(401)
  expect((await send(app, "DELETE", "tokens/%00", { cookie })).status).toBe(404)
  expect((await send(app, "PATCH", "users/%00", { cookie, body: { role: "editor" } })).status).toBe(404)
})

test("the schema and its history are served", async () => {
  const { app, tokens } = await openContentApp(emptyDb(), blogSchema)
  expect((await send(app, "GET", "schema", { token: tokens.read })).body.data).toEqual(blogSchema)
  const revisions = (await send(app, "GET", "schema/revisions", { token: tokens.drafts })).body.data
  expect(revisions).toEqual([
    { id: expect.stringMatching(/^r_/), seq: 1, source: "file", schema: blogSchema, createdAt: expect.any(String) },
  ])
})

test("wrong input for accounts is described, whatever it is", async () => {
  const { app, cookies } = await openApp(emptyDb(), blogSchema)
  const cookie = cookies.owner
  for (const body of [null, [], "x", 5, {}, { email: 1, password: [], role: {}, scope: 1 }])
    for (const [method, path] of [
      ["POST", "auth/join"],
      ["POST", "auth/login"],
      ["PATCH", "users/x"],
      ["POST", "invites"],
      ["POST", "tokens"],
    ] as const) {
      const { status, body: answer } = await send(app, method, path, { cookie, body })
      expect([path, status, answer.error.code]).toEqual([path, 422, "invalid"])
    }
})

test("a removed user, and an owner who became an editor, lose access on the next request", async () => {
  const { app, auth, cookies } = await openApp(emptyDb(), blogSchema)
  const users = await auth.listUsers()
  const idOf = (role: string) => users.find((user) => user.role === role)!.id
  const [owner, editor] = [idOf("owner"), idOf("editor")]
  const get = async (cookie: string, path: string) => (await send(app, "GET", path, { cookie })).status
  const setRole = async (cookie: string, id: string, role: string) =>
    (await send(app, "PATCH", `users/${id}`, { cookie, body: { role } })).status
  expect(await setRole(cookies.owner, editor, "owner")).toBe(200)
  expect(await get(cookies.editor, "users")).toBe(200)
  expect(await setRole(cookies.editor, owner, "editor")).toBe(200)
  expect(await get(cookies.owner, "users")).toBe(403)
  expect(await get(cookies.owner, "content/posts")).toBe(200)
  expect((await send(app, "DELETE", `users/${owner}`, { cookie: cookies.editor })).status).toBe(200)
  expect(await get(cookies.owner, "content/posts")).toBe(401)
  expect((await send(app, "DELETE", `users/${editor}`, { cookie: cookies.editor })).status).toBe(409)
})

test("a removed owner can't come back with an invite they made", async () => {
  const { app, auth, cookies } = await openApp(emptyDb(), blogSchema)
  const { code } = (await send(app, "POST", "invites", { cookie: cookies.owner, body: { role: "owner" } })).body.data
  const users = await auth.listUsers()
  await auth.setRole(users.find((user) => user.role === "editor")!.id, "owner")
  await auth.removeUser(users.find((user) => user.role === "owner")!.id)
  const body = { code, email: "back@example.com", name: "Back", password: PASSWORD }
  expect((await send(app, "POST", "auth/join", { body })).status).toBe(403)
})

test("cookie requests from another origin or without one are refused, and reading still works", async () => {
  const { app, cookies, tokens, store } = await openApp(emptyDb(), blogSchema)
  const cookie = cookies.owner
  const create = async (call: Call) =>
    (await send(app, "POST", "content/posts", { body: { title: "Hi" }, ...call })).status
  expect(await create({ cookie })).toBe(201)
  for (const origin of ["http://evil.example", "http://localhost:3000", "http://localhost.evil.example", "null", "", null])
    expect([origin, await create({ cookie, origin })]).toEqual([origin, 403])
  expect(await store.count("posts", { stage: "draft" })).toBe(1)
  expect((await send(app, "GET", "content/posts", { cookie, origin: null })).status).toBe(200)
  // Browsers never add tokens on their own, so those work from anywhere.
  expect(await create({ token: tokens.write, origin: "http://evil.example" })).toBe(201)
  // Another website can't log a visitor in to someone else's account either.
  const elsewhere = { ...login("owner@example.com"), origin: "http://evil.example" }
  expect((await send(app, "POST", "auth/login", elsewhere)).status).toBe(403)
  expect((await send(app, "POST", "auth/login", login("owner@example.com"))).status).toBe(200)
})

test("behind an https proxy the cookie is Secure and the public origin is accepted", async () => {
  const { options } = await openApp(emptyDb(), blogSchema)
  const app = createApp({ ...options, publicUrl: "https://cms.example.com" })
  const origin = "https://cms.example.com"
  const answer = await send(app, "POST", "auth/login", { ...login("owner@example.com"), origin })
  expect(answer.headers.get("set-cookie")).toMatch(/; Secure/)
  const cookie = cookieFrom(answer.headers)
  expect((await send(app, "POST", "content/posts", { cookie, origin, body: { title: "Hi" } })).status).toBe(201)
  for (const wrong of ["http://cms.example.com", "http://localhost"])
    expect((await send(app, "POST", "content/posts", { cookie, origin: wrong, body: {} })).status).toBe(403)
  expect((await send(app, "POST", "auth/logout", { cookie, origin })).headers.get("set-cookie")).toMatch(/; Secure/)
})

test("an invite comes with a join link on the public address", async () => {
  const { options, cookies } = await openApp(emptyDb(), blogSchema)
  const app = createApp({ ...options, publicUrl: "https://cms.example.com" })
  const origin = "https://cms.example.com"
  const answer = await send(app, "POST", "invites", { cookie: cookies.owner, origin, body: { role: "editor" } })
  const { code, link } = answer.body.data
  expect([answer.status, link]).toEqual([201, `https://cms.example.com/admin/join?code=${encodeURIComponent(code)}`])
})

test("without a public address the link uses the request's", async () => {
  const { app, cookies } = await openApp(emptyDb(), blogSchema)
  const { code, link } = (await send(app, "POST", "invites", { cookie: cookies.owner, body: { role: "editor" } })).body.data
  expect(link).toBe(`http://localhost/admin/join?code=${encodeURIComponent(code)}`)
})

test("looking up the account keeps the browser's cookie as long as the session", async () => {
  const { app, cookies } = await openApp(emptyDb(), blogSchema)
  const { headers } = await send(app, "GET", "auth", { cookie: cookies.owner })
  expect(headers.get("set-cookie")).toContain(`${cookies.owner}; Max-Age=2592000`)
  expect((await send(app, "GET", "auth", { cookie: "powcket_session=x" })).headers.get("set-cookie")).toBeNull()
})

test("the 11th try for an email is refused, even with the right password, and others can still log in", async () => {
  const { app } = await openApp(emptyDb(), blogSchema)
  const from = "203.0.113.5"
  const wrong = () => send(app, "POST", "auth/login", { ...login(" Owner@example.com", "wrong horse"), from })
  const statuses = (await Promise.all(Array.from({ length: 12 }, wrong))).map(({ status }) => status)
  expect(statuses.filter((status) => status === 401)).toHaveLength(10)
  const refused = await send(app, "POST", "auth/login", { ...login("owner@example.com"), from })
  expect([refused.status, refused.body.error.code]).toEqual([429, "rate_limited"])
  expect(refused.headers.get("retry-after")).toBe("900")
  expect((await send(app, "POST", "auth/login", { ...login("editor@example.com"), from })).status).toBe(200)
  const elsewhere = { ...login("owner@example.com"), from: "203.0.113.6" }
  expect((await send(app, "POST", "auth/login", elsewhere)).status).toBe(200)
})

test("an account gets 100 tries in all, however many networks they come from", async () => {
  const { app } = await openApp(emptyDb(), blogSchema)
  // 10 tries from each of 20 networks, which each stay inside their own limits. Without a password nothing is
  // hashed, but each still counts.
  const tries = Array.from({ length: 200 }, (_, n) => send(app, "POST", "auth/login", { body: { email: "owner@example.com" }, from: `2001:db8:0:${n % 20}::1` }))
  const statuses = (await Promise.all(tries)).map(({ status }) => status)
  expect(statuses.filter((status) => status !== 429)).toHaveLength(100)
  const fresh = "2001:db8:1:1::1"
  expect((await send(app, "POST", "auth/login", { ...login("owner@example.com"), from: fresh })).status).toBe(429)
  expect((await send(app, "POST", "auth/login", { ...login("editor@example.com"), from: fresh })).status).toBe(200)
})

test("a browser that logged in to an account before still can, after others use up its tries", async () => {
  const { app } = await openApp(emptyDb(), blogSchema)
  const markOf = async (email: string) => {
    const { headers } = await send(app, "POST", "auth/login", { ...login(email), from: "198.51.100.1" })
    return /powcket_device=[^;]+/.exec(headers.get("set-cookie") ?? "")?.[0]
  }
  const owners = await markOf("owner@example.com")
  const editors = await markOf("editor@example.com")
  expect(owners).toMatch(/^powcket_device=[\w-]{43}$/)
  const tries = Array.from({ length: 200 }, (_, n) => send(app, "POST", "auth/login", { body: { email: "owner@example.com" }, from: `2001:db8:0:${n % 20}::1` }))
  await Promise.all(tries)
  const fresh = (cookie: string) => send(app, "POST", "auth/login", { ...login("owner@example.com"), cookie, from: "2001:db8:1:1::1" })
  for (const cookie of ["powcket_device=x", "powcket_device=" + "a".repeat(43), editors!]) expect([cookie, (await fresh(cookie)).status]).toEqual([cookie, 429])
  expect((await fresh(owners!)).status).toBe(200)
})

test("a successful login starts the count for that email again", async () => {
  const { app } = await openApp(emptyDb(), blogSchema)
  for (let round = 0; round < 2; round++) {
    const wrong = () => send(app, "POST", "auth/login", login("owner@example.com", "wrong horse"))
    await Promise.all(Array.from({ length: 9 }, wrong))
    expect((await send(app, "POST", "auth/login", login("owner@example.com"))).status).toBe(200)
  }
})

test("one address gets 100 tries in total, for logging in and joining together", async () => {
  const { app } = await openApp(emptyDb(), blogSchema)
  // Wrong input is refused before any password is hashed, but still counts.
  const join = (n: number, from: string) =>
    send(app, "POST", "auth/join", { body: { email: `${n}`, code: "x", name: "x", password: "x" }, from })
  for (let n = 0; n < 100; n++) expect((await join(n, `2001:db8:0:1::${n.toString(16)}`)).status).toBe(422)
  expect((await join(100, "2001:db8:0:1:ffff::1")).status).toBe(429) // the same network
  const call = { ...login("owner@example.com"), from: "2001:db8:0:1::5" }
  expect((await send(app, "POST", "auth/login", call)).status).toBe(429)
  expect((await join(101, "2001:db8:0:2::1")).status).toBe(422)
})

test("guessing the current password with a stolen session is limited", async () => {
  const { app, cookies } = await openApp(emptyDb(), blogSchema)
  const cookie = cookies.editor
  const change = (currentPassword: string) =>
    send(app, "PATCH", "auth/me", { cookie, body: { password: "battery staple", currentPassword } })
  const answers = await Promise.all(Array.from({ length: 10 }, () => change("wrong horse")))
  expect(new Set(answers.map(({ status }) => status))).toEqual(new Set([422]))
  expect((await change(PASSWORD)).status).toBe(429)
  expect((await send(app, "PATCH", "auth/me", { cookie, body: { name: "Ed" } })).status).toBe(200)
})

test("with trustProxy visitors are counted apart, and without it X-Forwarded-For is ignored", async () => {
  const { app, options } = await openApp(emptyDb(), blogSchema)
  const proxied = createApp({ ...options, trustProxy: true })
  const refusals = async (target: typeof app, forwarded: (n: number) => string) => {
    const wrong = login("owner@example.com", "wrong horse")
    const calls = Array.from({ length: 11 }, (_, n) =>
      send(target, "POST", "auth/login", { ...wrong, from: "127.0.0.1", headers: { "x-forwarded-for": forwarded(n) } }),
    )
    return (await Promise.all(calls)).filter(({ status }) => status === 429).length
  }
  expect(await refusals(proxied, (n) => `203.0.113.${n}`)).toBe(0)
  // Only the last address was added by the proxy. A visitor can send anything before it.
  expect(await refusals(proxied, (n) => `10.0.0.${n}, 198.51.100.7:${5000 + n}`)).toBe(1)
  expect(await refusals(app, (n) => `203.0.113.${n}`)).toBe(1)
})

test("browsers on other websites can read content with a token, and never with a cookie", async () => {
  const { app, tokens, cookies } = await openApp(emptyDb(), blogSchema)
  const origin = "https://www.example.com"
  for (const path of ["content/posts", "content/posts/query", "content/posts/x/publish", "singletons/siteSettings"]) {
    const headers = { "access-control-request-method": "POST", "access-control-request-headers": "authorization" }
    const preflight = await send(app, "OPTIONS", path, { origin, headers })
    expect([path, preflight.status]).toEqual([path, 204])
    expect(preflight.headers.get("access-control-allow-origin")).toBe("*")
    expect(preflight.headers.get("access-control-allow-headers")).toBe("authorization,content-type")
    expect(preflight.headers.get("access-control-allow-credentials")).toBeNull()
  }
  for (const call of [{ token: tokens.read }, { token: "wrong" }, { cookie: cookies.owner }, {}]) {
    const { headers } = await send(app, "GET", "content/posts", { ...call, origin })
    expect(headers.get("access-control-allow-origin")).toBe("*") // also on errors, so the site can read them
    expect(headers.get("access-control-allow-credentials")).toBeNull()
  }
  for (const path of ["auth", "users", "schema", "schema/revisions", "tokens"])
    for (const method of ["OPTIONS", "GET"]) {
      const { headers } = await send(app, method, path, { cookie: cookies.owner, origin })
      expect([path, headers.get("access-control-allow-origin")]).toEqual([path, null])
    }
})

test("drafts and accounts are never cached", async () => {
  const { app, cookies, tokens } = await openApp(emptyDb(), blogSchema)
  const cacheFor = async (path: string, call: Call) => {
    const { headers } = await send(app, "GET", path, call)
    return [headers.get("cache-control"), headers.get("vary")]
  }
  const draft = `q=${encodeURIComponent('{"stage":"draft"}')}`
  const token = tokens.drafts
  for (const path of [`content/posts?${draft}`, `content/posts/count?${draft}`, `singletons/siteSettings?${draft}`, "content/nope"])
    expect([path, (await cacheFor(path, { token }))[0]]).toEqual([path, "no-store"])
  for (const path of ["auth", "users", "tokens", "invites", "schema", "schema/revisions"])
    expect([path, (await cacheFor(path, { cookie: cookies.owner }))[0]]).toEqual([path, "no-store"])
  for (const path of ["content/posts", "content/posts/count", "singletons/siteSettings"])
    expect([path, await cacheFor(path, { token })]).toEqual([path, [null, "Authorization, Cookie"]])
})

test("no answer contains a password hash, or a secret after it was first shown", async () => {
  const { app, cookies, tokens } = await openApp(emptyDb(), blogSchema)
  const cookie = cookies.owner
  const invite = (await send(app, "POST", "invites", { cookie, body: { role: "editor" } })).body.data.code
  const answers = [
    await send(app, "POST", "auth/login", login("owner@example.com")),
    await send(app, "PATCH", "auth/me", { cookie, body: { name: "Ann" } }),
    ...(await Promise.all(["auth", "users", "invites", "tokens"].map((path) => send(app, "GET", path, { cookie })))),
  ]
  const text = answers.map((answer) => answer.text).join()
  expect(text).toContain("owner@example.com")
  expect(text).not.toMatch(/hash|scrypt|[0-9a-f]{64}/i)
  for (const secret of [invite, ...Object.values(tokens), cookie.split("=")[1]!]) expect(text).not.toContain(secret)
})
