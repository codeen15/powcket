import { existsSync } from "node:fs"
import { mkdtemp, readdir, rm, writeFile } from "node:fs/promises"
import { get as httpGet, request, type IncomingMessage, type Server } from "node:http"
import { Server as NetServer } from "node:net"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, expect, test, vi } from "vitest"
import { createApp } from "../src/api/app.ts"
import { openDatabase, type Db } from "../src/db/open.ts"
import { createFiles } from "../src/files/files.ts"
import { diskStorage } from "../src/files/disk.ts"
import { startServer } from "../src/server.ts"
import { openApp, openContentApp, send, tokenFor, type Call, type ContentApp } from "./access.ts"
import { describeEachDb } from "./databases.ts"
import { blogSchema } from "./fixtures.ts"
import { gif, heic, pdf, png, text, webp } from "./images.ts"

let cleanUps: (() => unknown)[] = []
afterEach(async () => {
  for (const cleanUp of cleanUps.reverse()) await cleanUp()
  cleanUps = []
})

async function setUp(db: Db) {
  const opened = await openApp(db, blogSchema)
  cleanUps.push(() => opened.files.storage.close())
  return opened
}
type Raw = Uint8Array<ArrayBufferLike>
const upload = (opened: Pick<ContentApp, "app" | "tokens">, name: string, bytes: Raw, call: Call = { token: opened.tokens.write }) =>
  send(opened.app, "POST", `files?name=${encodeURIComponent(name)}`, { ...call, raw: new Uint8Array(bytes) })
const uploaded = async (opened: ContentApp, name: string, bytes: Raw) => {
  const { status, body } = await upload(opened, name, bytes)
  expect(status).toBe(201)
  return body.data
}
const get = (opened: ContentApp, path: string, headers: Record<string, string> = {}, method = "GET") =>
  opened.app.request(`http://localhost${path}`, { method, headers })
const storedFiles = async (folder: string) =>
  existsSync(folder) ? (await readdir(folder, { recursive: true, withFileTypes: true })).filter((item) => item.isFile()) : []

describeEachDb("files", (open) => {
  test("an upload is stored, recorded and served byte for byte", async () => {
    const opened = await setUp(await open())
    const bytes = png(300, 200)
    const { status, body } = await upload(opened, "Team Photo 報告.PNG", bytes, { cookie: opened.cookies.editor })
    expect(status).toBe(201)
    const { id } = body.data
    expect(body.data).toEqual({
      id: expect.stringMatching(/^[0-9a-f-]{36}$/),
      url: `http://localhost/files/${id}/team-photo.png`,
      path: `/files/${id}/team-photo.png`,
      thumbnailPath: null,
      name: "Team Photo 報告.PNG",
      type: "image/png",
      kind: "image",
      size: bytes.length,
      width: 300,
      height: 200,
      alt: "",
      createdAt: expect.stringMatching(/Z$/),
      createdBy: { kind: "user", name: "editor" },
    })
    const answer = await get(opened, body.data.path)
    expect(answer.status).toBe(200)
    expect(new Uint8Array(await answer.arrayBuffer())).toEqual(new Uint8Array(bytes))
    expect((await send(opened.app, "GET", `files/${id}`, { token: opened.tokens.drafts })).body.data).toMatchObject(body.data)
  })

  test("the list is newest first, with a total, search, kind, limit and offset", async () => {
    const opened = await setUp(await open())
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-01-01T00:00:00Z") })
    cleanUps.push(() => vi.useRealTimers())
    for (const [name, bytes] of [["Cat.png", png(1, 1)], ["100%_done.pdf", pdf()], ["cat video.mp4", text("x")], ["cat.zip", text("x")]] as const) {
      await uploaded(opened, name, bytes)
      vi.advanceTimersByTime(1000)
    }
    const list = async (query: string) => {
      const { status, body } = await send(opened.app, "GET", `files${query}`, { token: opened.tokens.drafts })
      return status === 200 ? [body.data.total, ...body.data.files.map((file: any) => file.name)] : status
    }
    expect(await list("")).toEqual([4, "cat.zip", "cat video.mp4", "100%_done.pdf", "Cat.png"])
    expect(await list("?search=CAT")).toEqual([3, "cat.zip", "cat video.mp4", "Cat.png"])
    expect(await list("?search=%25_")).toEqual([1, "100%_done.pdf"]) // these mean "anything" in SQL
    expect(await list("?search=_d")).toEqual([1, "100%_done.pdf"])
    expect(await list("?kind=image")).toEqual([1, "Cat.png"])
    expect(await list("?kind=document&search=cat")).toEqual([0])
    expect(await list("?limit=2&offset=1")).toEqual([4, "cat video.mp4", "100%_done.pdf"])
    for (const wrong of ["?kind=cats", "?limit=0", "?limit=101", "?limit=x", "?offset=-1", "?serach=cat"])
      expect([wrong, await list(wrong)]).toEqual([wrong, 400])
  })

  test("alt text can be changed and cleared, up to 1000 characters", async () => {
    const opened = await setUp(await open())
    const { id } = await uploaded(opened, "a.png", png(1, 1))
    const change = (body: unknown) => send(opened.app, "PATCH", `files/${id}`, { token: opened.tokens.write, body })
    expect((await change({ alt: "A red bike" })).body.data.alt).toBe("A red bike")
    expect((await change({ alt: "" })).body.data.alt).toBe("")
    for (const wrong of [{ alt: "x".repeat(1001) }, { alt: null }, { alt: "a\0" }, {}, { alt: "x", name: "y" }, null])
      expect([wrong, (await change(wrong)).status]).toEqual([wrong, 422])
  })

  test("an address that can't be a file's is just not found", async () => {
    const opened = await setUp(await open())
    for (const wrong of ["/files/%00/x", "/files/a%00b/x", "/files/none/x"]) expect([wrong, (await get(opened, wrong)).status]).toEqual([wrong, 404])
  })
  test("a deleted file is gone, with its preview", async () => {
    const opened = await setUp(await open())
    const { id, path } = await uploaded(opened, "a.png", png(1, 1))
    const preview = await send(opened.app, "PUT", `files/${id}/thumbnail`, { token: opened.tokens.write, raw: new Uint8Array(webp.VP8(4, 3)) })
    expect(preview.body.data.thumbnailPath).toBe(`/files/${id}/_thumb.webp`)
    expect((await get(opened, preview.body.data.thumbnailPath)).headers.get("content-type")).toBe("image/webp")
    expect((await send(opened.app, "DELETE", `files/${id}`, { token: opened.tokens.write })).status).toBe(200)
    for (const gone of [path, preview.body.data.thumbnailPath]) expect((await get(opened, gone)).status).toBe(404)
    expect((await send(opened.app, "GET", `files/${id}`, { token: opened.tokens.drafts })).status).toBe(404)
    expect(await storedFiles(opened.files.storage.label)).toEqual([])
  })
})

async function setUpSqlite() {
  const db = openDatabase(":memory:")
  cleanUps.push(() => db.close())
  return setUp(db)
}

test("files that are safe to open are served to open", async () => {
  const opened = await setUpSqlite()
  const { path, id } = await uploaded(opened, "a.png", png(1, 1))
  const { headers } = await get(opened, path)
  expect(Object.fromEntries(headers)).toMatchObject({
    "content-type": "image/png",
    "content-length": String(png(1, 1).length),
    "cache-control": "public, max-age=31536000, immutable",
    "x-content-type-options": "nosniff",
    "access-control-allow-origin": "*",
    "accept-ranges": "bytes",
    etag: `"${id}"`,
  })
  expect(headers.get("content-disposition")).toBeNull()
  const unchanged = await get(opened, path, { "if-none-match": `W/"other", "${id}"` })
  expect([unchanged.status, await unchanged.text()]).toEqual([304, ""])
  expect((await get(opened, path, { "if-none-match": '"other"' })).status).toBe(200)
  const notes = await uploaded(opened, "notes.txt", text("é"))
  expect((await get(opened, notes.path)).headers.get("content-type")).toBe("text/plain; charset=utf-8")
})

test.each([
  ["logo.svg", text("<svg onload='alert(1)'>"), "image/svg+xml"],
  ["page.html", text("<script>alert(1)</script>"), "text/html"],
  ["photo.png", text("<script>alert(1)</script>"), "application/octet-stream"],
  ["photo.heic", heic(), "image/heic"],
])("%s downloads, inside a sandbox", async (name, bytes, type) => {
  const opened = await setUpSqlite()
  const { headers } = await get(opened, (await uploaded(opened, name, bytes)).path)
  expect(headers.get("content-type")).toBe(type)
  expect(headers.get("content-disposition")).toBe(`attachment; filename="${name}"; filename*=UTF-8''${name}`)
  expect(headers.get("content-security-policy")).toBe("default-src 'none'; sandbox")
  expect(headers.get("x-content-type-options")).toBe("nosniff")
})

test("a name can't add headers", async () => {
  const opened = await setUpSqlite()
  const { headers } = await get(opened, (await uploaded(opened, 'a"\r\nx-bad: 1;é.svg', text("<svg>"))).path)
  expect(headers.get("x-bad")).toBeNull()
  expect(headers.get("content-disposition")).toBe(`attachment; filename="a-x-bad-1-e.svg"; filename*=UTF-8''a%22%0D%0Ax-bad%3A%201%3B%C3%A9.svg`)
})

test("a part of a file can be asked for", async () => {
  const opened = await setUpSqlite()
  const { path } = await uploaded(opened, "a.mp4", text("abcdef"))
  const part = async (range: string, headers = {}) => {
    const answer = await get(opened, path, { range, ...headers })
    return [answer.status, await answer.text(), answer.headers.get("content-range"), answer.headers.get("content-length")]
  }
  expect(await part("bytes=0-0")).toEqual([206, "a", "bytes 0-0/6", "1"])
  expect(await part("bytes=2-")).toEqual([206, "cdef", "bytes 2-5/6", "4"])
  expect(await part("bytes=-3")).toEqual([206, "def", "bytes 3-5/6", "3"])
  expect(await part("bytes=-99")).toEqual([206, "abcdef", "bytes 0-5/6", "6"])
  expect(await part("bytes=4-99")).toEqual([206, "ef", "bytes 4-5/6", "2"])
  for (const past of ["bytes=6-", "bytes=99-100", "bytes=-0"])
    expect([past, ...(await part(past)).slice(0, 3)]).toEqual([past, 416, "", "bytes */6"])
  for (const whole of ["bytes=0-1,3-4", "bytes=3-1", "lines=1-2", "bytes=a-b", "bytes=-"])
    expect([whole, ...(await part(whole)).slice(0, 2)]).toEqual([whole, 200, "abcdef"])
  expect((await part("bytes=0-0", { "if-range": '"other"' }))[0]).toBe(200)
})

test("only the exact address of a file answers", async () => {
  const opened = await setUpSqlite()
  const { path, id } = await uploaded(opened, "a.png", png(1, 1))
  for (const wrong of [`/files/${id}/b.png`, `/files/${id}`, `/files/${id}/`, `/files/${crypto.randomUUID()}/a.png`, "/files/", "/files/%00/a.png", `/files/${id}/%2e%2e/a.png`, `/files/${id}/_thumb.webp`, `${path}/x`, `/files/${id}/%ff`]) {
    const answer = await get(opened, wrong)
    expect([wrong, answer.status, answer.headers.get("cache-control")]).toEqual([wrong, 404, "no-store"])
  }
  await opened.files.storage.delete(path.slice(1))
  expect((await get(opened, path)).status).toBe(404) // recorded, but lost by the storage
})

test("what can't be uploaded is refused before anything is stored", async () => {
  const opened = await setUpSqlite()
  const { app, tokens, options, files } = opened
  const token = tokens.write
  const empty = await upload(opened, "a.txt", new Uint8Array())
  expect([empty.status, empty.body.error.message]).toEqual([422, "The file is empty"])
  const unsized = await app.request("http://localhost/api/files?name=a.txt", { method: "POST", headers: { authorization: `Bearer ${token}` }, body: "abc" })
  expect([unsized.status, ((await unsized.json()) as any).error.code]).toEqual([411, "length_required"])
  for (const query of ["", "?name=", `?name=${"x".repeat(256)}`, "?name=%00"])
    expect([query, (await send(app, "POST", `files${query}`, { token, raw: new Uint8Array(3) })).status]).toEqual([query, 422])

  const small = createApp({ ...options, files: createFiles(options.db, files.storage, 2 * 1024 * 1024) })
  const tooLarge = await send(small, "POST", "files?name=a.txt", { token, raw: new Uint8Array(2 * 1024 * 1024 + 1) })
  expect([tooLarge.status, tooLarge.body.error.message]).toEqual([413, "The file is larger than 2 MB"])
  expect((await send(small, "POST", "files?name=a.txt", { token, raw: new Uint8Array(2 * 1024 * 1024) })).status).toBe(201)
  expect((await files.find({})).total).toBe(1)
})

test("another website can't upload through a visitor's browser", async () => {
  const opened = await setUpSqlite()
  const { cookies, tokens } = opened
  expect((await upload(opened, "a.png", png(1, 1), { cookie: cookies.owner, origin: "https://evil.example" })).status).toBe(403)
  expect((await upload(opened, "a.png", png(1, 1), { cookie: cookies.owner, origin: null })).status).toBe(403)
  expect((await upload(opened, "a.png", png(1, 1), { token: tokens.write, origin: "https://site.example" })).status).toBe(201)
})

test("other routes still only take JSON of at most 5 MB", async () => {
  const { app, tokens } = await setUpSqlite()
  const raw = new Uint8Array(3)
  for (const [method, path] of [["POST", "content/posts"], ["PATCH", "files/none"], ["POST", "files/none"], ["PUT", "files"]] as const)
    expect([path, (await send(app, method, path, { token: tokens.write, raw })).status]).toEqual([path, 415])
  expect((await send(app, "POST", "content/posts", { token: tokens.write, body: { title: "x".repeat(5 * 1024 * 1024) } })).status).toBe(413)
})

test("a preview must be a small WebP or PNG, and replaces the earlier one", async () => {
  const opened = await setUpSqlite()
  const { id } = await uploaded(opened, "a.png", png(1, 1))
  const put = (bytes: Raw) => send(opened.app, "PUT", `files/${id}/thumbnail`, { token: opened.tokens.write, raw: new Uint8Array(bytes) })
  for (const wrong of [gif(1, 1), text("<svg>"), new Uint8Array()]) expect((await put(wrong)).status).toBe(422)
  expect((await put(Uint8Array.from([...png(1, 1), ...new Uint8Array(500 * 1024)]))).status).toBe(413)
  const first = (await put(webp.VP8(4, 3))).body.data.thumbnailPath
  const second = (await put(png(4, 3))).body.data.thumbnailPath
  expect([first, second]).toEqual([`/files/${id}/_thumb.webp`, `/files/${id}/_thumb.png`])
  expect([(await get(opened, first)).status, (await get(opened, second)).status]).toEqual([404, 200])
})

test("a storage that fails says so, without a record", async () => {
  const log = vi.spyOn(console, "error").mockImplementation(() => {})
  cleanUps.push(() => log.mockRestore())
  const { options, tokens } = await setUpSqlite()
  const folder = await mkdtemp(join(tmpdir(), "powcket-"))
  cleanUps.push(() => rm(folder, { recursive: true }))
  await writeFile(join(folder, "files"), "in the way")
  const files = createFiles(options.db, diskStorage(folder), 1000)
  const { status, body } = await send(createApp({ ...options, files }), "POST", "files?name=a.txt", { token: tokens.write, raw: new Uint8Array(3) })
  expect([status, body.error.code]).toEqual([503, "storage_failed"])
  expect(log).toHaveBeenCalledOnce()
  expect((await files.find({})).total).toBe(0)
})

async function runServer(options: { files?: string; maxUpload?: number; idleMs?: number; stallMs?: number; closeMs?: number } = {}) {
  const folder = await mkdtemp(join(tmpdir(), "powcket-"))
  cleanUps.push(() => rm(folder, { recursive: true, force: true }))
  const databaseUrl = join(folder, "data.db")
  const server = await startServer({ schema: blogSchema, databaseUrl, port: 0, ...options })
  let closing: Promise<void> | undefined
  const close = () => (closing ??= server.close())
  cleanUps.push(close)
  return { folder, server, close, headers: { authorization: `Bearer ${await tokenFor(databaseUrl)}` } }
}

test("a connection that drops halfway leaves no record and no file", async () => {
  const log = vi.spyOn(console, "error").mockImplementation(() => {})
  cleanUps.push(() => log.mockRestore())
  const { folder, server, headers } = await runServer()
  await new Promise<void>((resolve) => {
    const sending = request(`${server.url}/api/files?name=big.bin`, { method: "POST", headers: { ...headers, "content-length": 1_000_000 } })
    sending.on("error", () => resolve())
    sending.write(Buffer.alloc(400_000))
    const halfway = setInterval(async () => {
      if ((await storedFiles(join(folder, "files"))).length === 0) return
      clearInterval(halfway)
      sending.destroy(new Error("gone"))
    }, 10)
  })
  await vi.waitFor(async () => expect(await storedFiles(join(folder, "files"))).toEqual([]))
  const list = await fetch(`${server.url}/api/files`, { headers })
  expect(((await list.json()) as any).data.total).toBe(0)
  expect(log).not.toHaveBeenCalled() // nothing is wrong with the server
})

test("an upload may take as long as it needs", async () => {
  const listen = vi.spyOn(NetServer.prototype, "listen")
  cleanUps.push(() => listen.mockRestore())
  await runServer()
  const server = listen.mock.contexts[0] as Server
  expect(server.requestTimeout).toBe(0) // Node's own limit is 5 minutes for the whole file
  expect(server.headersTimeout).toBeGreaterThan(0)
})

test("an upload that stalls is ended, and one that is only slow isn't", async () => {
  const { folder, server, headers } = await runServer({ idleMs: 300 })
  const send = (name: string) => request(`${server.url}/api/files?name=${name}`, { method: "POST", headers: { ...headers, "content-length": 8 } })
  const slow = send("slow.bin")
  const answered = new Promise<IncomingMessage>((resolve, reject) => slow.on("response", resolve).on("error", reject))
  for (let sent = 0; sent < 8; sent++) {
    slow.write("x")
    await new Promise((resolve) => setTimeout(resolve, 100))
  }
  slow.end()
  const answer = await answered
  expect(answer.statusCode).toBe(201)
  answer.resume()

  const stalled = send("stalled.bin")
  const ended = new Promise((resolve) => stalled.on("error", resolve))
  stalled.write("x")
  expect(await ended).toMatchObject({ code: "ECONNRESET" })
  await vi.waitFor(async () => expect(await storedFiles(join(folder, "files"))).toHaveLength(1))
})

/** Starts a download of 40 MB and stops reading it. */
async function pausedDownload(server: { url: string }, headers: Record<string, string>) {
  const size = 40 * 1024 * 1024
  const sent = await fetch(`${server.url}/api/files?name=big.bin`, { method: "POST", headers, body: new Uint8Array(size) })
  const { path } = ((await sent.json()) as any).data
  const answer = await new Promise<IncomingMessage>((resolve, reject) => httpGet(server.url + path, { agent: false }, resolve).on("error", reject))
  answer.on("error", () => {})
  answer.pause()
  return { answer, size }
}

test("a download that pauses can go on", async () => {
  const { server, headers } = await runServer({ idleMs: 200 })
  const { answer, size } = await pausedDownload(server, headers)
  await new Promise((resolve) => setTimeout(resolve, 700))
  let got = 0
  for await (const chunk of answer) got += chunk.length
  expect(got).toBe(size)
})

test("a download that doesn't go on within the limit is ended, so it can't hold the connection for ever", async () => {
  const { server, headers } = await runServer({ idleMs: 200, stallMs: 500 })
  const { answer, size } = await pausedDownload(server, headers)
  await new Promise((resolve) => setTimeout(resolve, 1500))
  let got = 0
  try {
    for await (const chunk of answer) got += chunk.length
  } catch {
    // ended halfway
  }
  expect(got).toBeLessThan(size)
})

test("the server stops even while someone holds a download open", async () => {
  const { server, close, headers } = await runServer({ closeMs: 100 })
  const { answer } = await pausedDownload(server, headers)
  cleanUps.push(() => answer.destroy())
  const closed = close().then(() => "closed")
  const late = new Promise((resolve) => setTimeout(() => resolve("still open"), 2000))
  const outcome = await Promise.race([closed, late])
  answer.destroy()
  await closed
  expect(outcome).toBe("closed")
})

test("works over the network, with HEAD and the limit", async () => {
  const { server, headers, folder } = await runServer({ maxUpload: 1 })
  const bytes = new Uint8Array(900_000).fill(7)
  const sent = await fetch(`${server.url}/api/files?name=a.bin`, { method: "POST", headers, body: bytes })
  const { path } = ((await sent.json()) as any).data
  const head = await fetch(server.url + path, { method: "HEAD" })
  expect([head.status, head.headers.get("content-length"), await head.text()]).toEqual([200, "900000", ""])
  expect(new Uint8Array(await (await fetch(server.url + path)).arrayBuffer())).toEqual(bytes)
  const refused = await fetch(`${server.url}/api/files?name=b.bin`, { method: "POST", headers, body: new Uint8Array(1_100_000) })
  expect(refused.status).toBe(413)
  expect(await storedFiles(join(folder, "files"))).toHaveLength(1)
  expect(server.storage).toEqual({ label: join(folder, "files"), problem: null })
})

test("a server whose storage doesn't work still starts, and reports it", async () => {
  const folder = await mkdtemp(join(tmpdir(), "powcket-"))
  cleanUps.push(() => rm(folder, { recursive: true }))
  await writeFile(join(folder, "taken"), "a file")
  const { server, headers } = await runServer({ files: join(folder, "taken") })
  expect(server.storage.problem).toContain(join(folder, "taken"))
  expect((await fetch(`${server.url}/api/content/posts`, { headers })).status).toBe(200)
})
