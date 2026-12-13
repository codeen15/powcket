import { mkdtemp, rm } from "node:fs/promises"
import { createServer, type RequestListener } from "node:http"
import type { AddressInfo } from "node:net"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, expect, test } from "vitest"
import { createApp } from "../src/api/app.ts"
import { openDatabase } from "../src/db/open.ts"
import { checkDomain, instanceId, parseFilesUrl, readFilesUrl, saveFilesUrl } from "../src/files/domain.ts"
import { startServer } from "../src/server.ts"
import { openApp, send, tokenFor } from "./access.ts"
import { describeEachDb } from "./databases.ts"
import { blogSchema, insertFile } from "./fixtures.ts"

let cleanUps: (() => unknown)[] = []
afterEach(async () => {
  for (const cleanUp of cleanUps.reverse()) await cleanUp()
  cleanUps = []
})

async function setUp(publicUrl?: string) {
  const db = openDatabase(":memory:")
  cleanUps.push(() => db.close())
  const opened = await openApp(db, blogSchema)
  cleanUps.push(() => opened.files.storage.close())
  const app = createApp({ ...opened.options, publicUrl })
  const origin = publicUrl ?? "http://localhost"
  const change = (body: unknown) => send(app, "PUT", "settings/files", { cookie: opened.cookies.owner, origin, body })
  return { ...opened, db, app, change }
}
/** A server on this computer that answers every request the same way. */
async function listen(answer: RequestListener) {
  const server = createServer(answer)
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))
  cleanUps.push(() => {
    server.closeAllConnections()
    server.close()
  })
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`
}

describeEachDb("files domain", (open) => {
  test("is kept in the database, and the instance id never changes", async () => {
    const db = await open()
    await openApp(db, blogSchema)
    const id = await instanceId(db)
    expect(id).toMatch(/^[0-9a-f-]{36}$/)
    expect(await Promise.all([instanceId(db), instanceId(db)])).toEqual([id, id])
    expect(await readFilesUrl(db)).toBeNull()
    await saveFilesUrl(db, "https://a.example.com")
    await saveFilesUrl(db, "https://b.example.com")
    expect(await readFilesUrl(db)).toBe("https://b.example.com")
    await saveFilesUrl(db, null)
    expect(await readFilesUrl(db)).toBeNull()
  })
})

test("addresses use the files domain, then the public url, then the request", async () => {
  const bare = await setUp()
  await insertFile(bare.db, "m1")
  const post = await bare.store.create("posts", { title: "Hi", cover: "m1" })
  await bare.store.publish("posts", post.id)
  const proxied = createApp({ ...bare.options, publicUrl: "https://cms.example.com" })
  const q = encodeURIComponent(JSON.stringify({ include: { cover: true } }))
  const addresses = async (app: typeof proxied) => [
    (await send(app, "GET", `content/posts?q=${q}`, { token: bare.tokens.read })).body.data[0].cover.url,
    (await send(app, "GET", "files/m1", { token: bare.tokens.drafts })).body.data.url,
  ]
  const at = (base: string) => [`${base}/files/m1/a-photo.png`, `${base}/files/m1/a-photo.png`]
  expect(await addresses(bare.app)).toEqual(at("http://localhost"))
  expect(await addresses(proxied)).toEqual(at("https://cms.example.com"))
  await saveFilesUrl(bare.db, "https://assets.example.com")
  expect(await addresses(proxied)).toEqual(at("https://assets.example.com"))
  // It became the same as the public url later, such as when the site moved.
  await saveFilesUrl(bare.db, "https://cms.example.com")
  expect(await addresses(proxied)).toEqual(at("https://cms.example.com"))
  expect((await proxied.request("https://cms.example.com/api/health")).status).toBe(200)
})

test("only files answer on the files domain", async () => {
  const { app, files, db } = await setUp("https://cms.example.com")
  const bytes = new Blob(["hi"])
  const file = await files.upload({ originalName: "a.txt", size: 2, body: bytes.stream(), by: { kind: "user", id: "x" } })
  await saveFilesUrl(db, "https://assets.example.com")
  const status = async (url: string) => (await app.request(url)).status
  for (const path of ["/", "/admin", "/admin/login", "/api/health", "/api/auth", "/files"])
    expect([path, await status(`https://assets.example.com${path}`)]).toEqual([path, 404])
  expect(await status("http://ASSETS.example.com/api/health")).toBe(404) // a proxy talks plain HTTP to powcket
  for (const host of ["assets.example.com", "cms.example.com"])
    expect([host, await status(`https://${host}/files/${file.id}/a.txt`)]).toEqual([host, 200])
  expect(await status("https://cms.example.com/api/health")).toBe(200)
})

test.each([
  ["https://assets.example.com", "https://assets.example.com"],
  ["https://Assets.example.com/", "https://assets.example.com"],
  ["http://localhost:4400", "http://localhost:4400"],
  ["http://127.0.0.1:1", "http://127.0.0.1:1"],
  ["http://[::1]:1", "http://[::1]:1"],
])("%s can be a files domain", (text, url) => expect(parseFilesUrl(text)).toBe(url))
test.each(["http://assets.example.com", "https://example.com/files", "https://example.com?a=1", "https://a:b@example.com", "assets.example.com", "ftp://example.com", "", 5, {}])(
  "%j can't be a files domain",
  (text) => expect(() => parseFilesUrl(text)).toThrow(expect.objectContaining({ code: "invalid", issues: [expect.objectContaining({ path: "url" })] })),
)

test("the screen gets the domain, the default and the storage", async () => {
  const { app, cookies, files } = await setUp("https://cms.example.com")
  const { body } = await send(app, "GET", "settings/files", { cookie: cookies.owner })
  expect(body.data).toEqual({ url: null, defaultUrl: "https://cms.example.com", storage: { label: files.storage.label, problem: null } })
})

test("the address of the admin is refused", async () => {
  for (const [publicUrl, url] of [["https://cms.example.com", "https://cms.example.com"], [undefined, "http://localhost"]] as const) {
    const { change, db } = await setUp(publicUrl)
    const { status, body } = await change({ url, force: true })
    expect([status, body.error.issues[0].path]).toEqual([422, "url"])
    expect(await readFilesUrl(db)).toBeNull()
  }
})

test("a domain is checked before it's saved, unless forced, and null removes it", async () => {
  const { change, db, app } = await setUp()
  const check = await app.request("http://localhost/files/check")
  expect([check.status, await check.text(), check.headers.get("cache-control")]).toEqual([200, await instanceId(db), "no-store"])

  const right = await listen(async (request, response) => void response.end(request.url === "/files/check" ? await instanceId(db) : "?"))
  const wrong = await listen((_request, response) => void response.end("another website"))
  const refused = await change({ url: wrong })
  expect([refused.status, refused.body.error.code]).toEqual([409, "unreachable_domain"])
  expect(refused.text).not.toContain("another website")
  expect(await readFilesUrl(db)).toBeNull()
  expect((await change({ url: right })).body.data.url).toBe(right)
  expect((await change({ url: wrong, force: true })).body.data.url).toBe(wrong)
  expect((await change({ url: null })).body.data.url).toBeNull()
  for (const body of [{}, null, { url: "https://a.example.com", forse: true }, { url: null, force: "yes" }])
    expect([body, (await change(body)).status]).toEqual([body, 422])
})

test("checking never follows, waits or reads for long", async () => {
  const right = await listen((_request, response) => void response.end("id"))
  expect(await checkDomain(right, "id")).toBe(true)
  expect(await checkDomain(right, "other")).toBe(false)
  expect(await checkDomain(await listen((_request, response) => void response.writeHead(302, { location: right }).end()), "id")).toBe(false)
  expect(await checkDomain(await listen((_request, response) => void response.writeHead(500).end("id")), "id")).toBe(false)
  expect(await checkDomain(await listen(() => {}), "id", 100)).toBe(false)
  // Starts right and never ends.
  const endless = await listen((_request, response) => {
    const timer = setInterval(() => response.write("id".repeat(100)), 1)
    response.on("close", () => clearInterval(timer))
  })
  const start = performance.now()
  expect(await checkDomain(endless, "id")).toBe(false)
  expect(performance.now() - start).toBeLessThan(2000)
  expect(await checkDomain("http://127.0.0.1:1", "id")).toBe(false)
})

test("every copy of the server sees a new domain at once", async () => {
  const folder = await mkdtemp(join(tmpdir(), "powcket-"))
  cleanUps.push(() => rm(folder, { recursive: true, force: true }))
  const databaseUrl = join(folder, "data.db")
  const start = async () => {
    const server = await startServer({ schema: blogSchema, databaseUrl, port: 0 })
    cleanUps.push(() => server.close())
    return server
  }
  const [first, second] = [await start(), await start()]
  const headers = { authorization: `Bearer ${await tokenFor(databaseUrl)}` }
  const sent = await fetch(`${first.url}/api/files?name=a.txt`, { method: "POST", headers, body: "abc" })
  const { id } = ((await sent.json()) as any).data
  const address = async () => ((await (await fetch(`${second.url}/api/files/${id}`, { headers })).json()) as any).data.url
  expect(await address()).toBe(`${second.url}/files/${id}/a.txt`)
  const db = openDatabase(databaseUrl)
  await saveFilesUrl(db, "https://assets.example.com")
  await db.close()
  expect(await address()).toBe(`https://assets.example.com/files/${id}/a.txt`)
})
