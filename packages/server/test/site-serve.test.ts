import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { createServer, get, type Server } from "node:http"
import type { AddressInfo } from "node:net"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import type { SchemaDef } from "@powcket/schema"
import { afterEach, beforeEach, expect, test, vi } from "vitest"
import { runCli } from "../src/cli.ts"
import { createAuth } from "../src/auth/auth.ts"
import { openDatabase } from "../src/db/open.ts"
import { replaceSchema, STARTER_FILE } from "../src/schema-file/write.ts"
import { startServer } from "../src/server.ts"
import { buildSite } from "../src/site/build.ts"
import { contentFromDatabase } from "../src/site/sources.ts"
import { tokenFor } from "./access.ts"

vi.setConfig({ testTimeout: 30_000 })

const schema: SchemaDef = {
  collections: {
    posts: {
      id: "c_posts",
      previewUrl: "/news/{slug}",
      fields: { title: { id: "f_title", type: "text" }, slug: { id: "f_slug", type: "slug", from: "title" } },
    },
  },
}
const SITE: Record<string, string | Uint8Array> = {
  "site.json": JSON.stringify({ name: "Kopi", url: "https://www.example.com" }),
  "styles.css": "h1 { color: red }",
  "scripts/menu.js": "console.log(1)",
  "public/favicon.svg": new Uint8Array([60, 115, 118, 103, 62, 0, 255]),
  "pages/index.html": `<pw-page title="Home"><h1>Home</h1><p pw-each="post in posts" pw-sort="title">{post.title}</p></pw-page>`,
  "pages/about.html": `<pw-page title="About"><h1>About</h1></pw-page>`,
  "pages/404.html": `<pw-page title="Not found"><h1>Not here</h1></pw-page>`,
  "pages/news/[slug].html": `<pw-page each="post in posts" title="{post.title}"><h1>{post.title}</h1></pw-page>`,
}

let folder: string
const running: { stop(): Promise<number> }[] = []
const servers: Server[] = []
beforeEach(async () => {
  folder = await mkdtemp(join(tmpdir(), "powcket-serve-"))
  await writeFile(join(folder, "powcket.schema.ts"), replaceSchema(STARTER_FILE, schema))
})
afterEach(async () => {
  for (const dev of running.splice(0)) await dev.stop()
  for (const server of servers.splice(0)) await new Promise((resolve) => server.close(resolve))
  await rm(folder, { recursive: true, force: true, maxRetries: 10 })
})

async function writeSiteFiles(files: Record<string, string | Uint8Array>) {
  for (const [path, content] of Object.entries(files)) {
    await mkdir(dirname(join(folder, "site", path)), { recursive: true })
    await writeFile(join(folder, "site", path), content)
  }
}
const database = () => join(folder, "data", "data.db")

/** Runs `powcket dev` in the test folder and waits until it is ready. */
async function startDev(port = "0") {
  const stop = new AbortController()
  let output = ""
  const io = { out: (text: string) => void (output += `${text}\n`), error: (text: string) => void (output += `${text}\n`), signal: stop.signal }
  const exit = runCli(["dev", "--schema", join(folder, "powcket.schema.ts"), "--database", database(), "--port", port], io)
  running.push({ stop: () => (stop.abort(), exit) })
  for (let n = 0; !/Press Ctrl\+C/.test(output); n++) {
    if (n > 200) throw new Error(`Not ready:\n${output}`)
    await new Promise((resolve) => setTimeout(resolve, 50))
  }
  const admin = /powcket is running at (http:\/\/\S+)/.exec(output)![1]!
  const token = await tokenFor(database())
  const api = async (method: string, path: string, body?: object) => {
    const response = await fetch(`${admin}/api/${path}`, {
      method,
      headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
      ...(body && { body: JSON.stringify(body) }),
    })
    return ((await response.json()) as { data: any }).data
  }
  return { output: () => output, admin, website: /Website +(http:\/\/\S+)/.exec(output)?.[1], api }
}

/** A GET with the path exactly as given, which fetch would clean up. */
function rawGet(url: string, path: string): Promise<{ status: number; text: string; headers: Record<string, unknown> }> {
  const { hostname, port } = new URL(url)
  return new Promise((resolve, reject) => {
    get({ hostname, port, path }, (response) => {
      let text = ""
      response.setEncoding("latin1")
      response.on("data", (chunk) => (text += chunk))
      response.on("end", () => resolve({ status: response.statusCode!, text, headers: response.headers }))
    }).on("error", reject)
  })
}

/** Listens to the page's change events. */
async function changes(website: string) {
  const response = await fetch(`${website}/_powcket/changes`)
  const reader = response.body!.getReader()
  let seen = 0
  let text = ""
  const decoder = new TextDecoder()
  const pending = (async () => {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) return
      text += decoder.decode(value, { stream: true })
    }
  })()
  void pending.catch(() => {})
  return {
    /** Whether a change came within `ms` since the last call. */
    async next(ms = 3000) {
      const until = Date.now() + ms
      while (Date.now() < until) {
        const count = text.split("data:").length - 1
        if (count > seen) {
          seen = count
          return true
        }
        await new Promise((resolve) => setTimeout(resolve, 25))
      }
      return false
    },
    close: () => reader.cancel(),
  }
}

async function publishPost(api: Awaited<ReturnType<typeof startDev>>["api"], title: string) {
  const post = await api("POST", "content/posts", { title })
  await api("POST", `content/posts/${post.id}/publish`)
  return post
}

test("without site/, dev is as it was", async () => {
  const dev = await startDev()
  expect(dev.output()).not.toContain("Website")
})

test("every kind of address", async () => {
  await writeSiteFiles(SITE)
  const dev = await startDev()
  expect(dev.website).toMatch(/^http:\/\/localhost:\d+$/)
  const website = dev.website!
  await publishPost(dev.api, "Kopi")

  const home = await fetch(website)
  expect(home.status).toBe(200)
  expect(home.headers.get("cache-control")).toBe("no-store")
  expect(await home.text()).toContain("<p>Kopi</p>")
  expect(await (await fetch(`${website}/about`)).text()).toContain("<h1>About</h1>")
  const slash = await fetch(`${website}/about/?a=1`, { redirect: "manual" })
  expect([slash.status, slash.headers.get("location")]).toEqual([308, "/about?a=1"])
  // Never to another website: //evil.example would be one.
  const away = await fetch(`${website}//a//evil.example/`, { redirect: "manual" })
  expect([away.status, away.headers.get("location")]).toEqual([308, "/a//evil.example"])
  expect(await (await fetch(`${website}/news/kopi`)).text()).toContain("<h1>Kopi</h1>")
  const missing = await fetch(`${website}/news/teh`)
  expect([missing.status, await missing.text()]).toEqual([404, expect.stringContaining("<h1>Not here</h1>")])
  expect(Buffer.from(await (await fetch(`${website}/favicon.svg`)).arrayBuffer())).toEqual(Buffer.from(SITE["public/favicon.svg"] as Uint8Array))
  expect(await (await fetch(`${website}/scripts/menu.js`)).text()).toBe("console.log(1)")
  const styles = await fetch(`${website}/styles.css`)
  expect([await styles.text(), styles.headers.get("content-type")]).toEqual(["h1 { color: red }", "text/css; charset=utf-8"])
  for (const path of ["/../powcket.schema.ts", "/%2e%2e/powcket.schema.ts", "/..%2fpowcket.schema.ts", "/scripts/..%2f..%2fpowcket.schema.ts", "/scripts/%2e%2e%5c..%5cpowcket.schema.ts"]) {
    const answer = await rawGet(website, path)
    expect([path, answer.status, answer.text.includes("collections")]).toEqual([path, 404, false])
  }
})

test("the next port is taken", async () => {
  await writeSiteFiles(SITE)
  const free = createServer()
  await new Promise<void>((resolve) => free.listen(0, "127.0.0.1", resolve))
  const port = (free.address() as AddressInfo).port
  await new Promise((resolve) => free.close(resolve))
  const taken = createServer()
  servers.push(taken)
  await new Promise<void>((resolve) => taken.listen(port + 1, "127.0.0.1", resolve))
  const dev = await startDev(String(port))
  expect(dev.website).toBe(`http://localhost:${port + 2}`)
})

test("open pages hear of changes", async () => {
  await writeSiteFiles(SITE)
  const dev = await startDev()
  const events = await changes(dev.website!)
  const post = await publishPost(dev.api, "Kopi")
  expect(await events.next()).toBe(true)
  await dev.api("PATCH", `content/posts/${post.id}`, { title: "Teh" })
  expect(await events.next(600)).toBe(false)

  await writeFile(join(folder, "site/pages/about.html"), `<pw-page title="About">\n<h1>{nothing}</h1></pw-page>`)
  expect(await events.next()).toBe(true)
  const broken = await fetch(`${dev.website}/about`)
  const text = await broken.text()
  expect(broken.status).toBe(500)
  expect(text).toContain("site/pages/about.html:2:5")
  expect(text).toContain("/_powcket/changes")
  await writeFile(join(folder, "site/pages/about.html"), `<pw-page title="About"><h1>Fixed</h1></pw-page>`)
  expect(await events.next()).toBe(true)
  expect(await (await fetch(`${dev.website}/about`)).text()).toContain("<h1>Fixed</h1>")
  await events.close()
})

test("previews show drafts", async () => {
  await writeSiteFiles(SITE)
  const dev = await startDev()
  const post = await publishPost(dev.api, "Kopi")
  await dev.api("PATCH", `content/posts/${post.id}`, { title: "Kopi O" })
  await dev.api("POST", "content/posts", { title: "Secret" })
  await dev.api("POST", "content/posts", { slug: "empty" })

  const db = openDatabase(database())
  const auth = createAuth(db)
  const { user, session } = await auth.join({ code: (await auth.createSetupCode())!, email: "owner@example.com", name: "Owner", password: "correct horse" })
  const key = await auth.createPreviewKey(user.id)
  const old = await createAuth(db, { now: () => new Date(Date.now() - 3 * 60 * 60 * 1000) }).createPreviewKey(user.id)
  await db.close()

  const page = async (path: string) => {
    const response = await fetch(`${dev.website}${path}`)
    return [response.status, (/<h1>(.*?)<\/h1>/.exec(await response.text()) ?? [])[1]]
  }
  expect(await page(`/news/kopi?powcket-preview=${key}`)).toEqual([200, "Kopi O"])
  expect(await page("/news/kopi")).toEqual([200, "Kopi"])
  expect(await page(`/news/secret?powcket-preview=${key}`)).toEqual([200, "Secret"])
  expect(await page("/news/secret")).toEqual([404, "Not here"])
  expect(await page(`/news/empty?powcket-preview=${key}`)).toEqual([200, ""])
  const expired = await fetch(`${dev.website}/news/kopi?powcket-preview=${old}`)
  expect([expired.status, await expired.text()]).toEqual([403, expect.stringContaining("This preview has expired. Open it again from the editor.")])

  // The admin links to the website at the other name.
  const ask = async (admin: string, path: string, method = "POST", body: object = { type: "posts", id: post.id }) => {
    const response = await fetch(`${admin}/api/${path}`, {
      method,
      headers: { "content-type": "application/json", cookie: `powcket_session=${session}`, origin: admin },
      body: JSON.stringify(body),
    })
    return ((await response.json()) as { data: any }).data
  }
  const port = new URL(dev.website!).port
  expect((await ask(dev.admin, "preview")).url).toMatch(new RegExp(`^http://localhost:${port}/news/kopi\\?powcket-preview=`))
  const atLocalhost = dev.admin.replace("127.0.0.1", "localhost")
  expect((await ask(atLocalhost, "preview")).url).toMatch(new RegExp(`^http://127\\.0\\.0\\.1:${port}/news/kopi\\?`))
  await ask(dev.admin, "settings/preview", "PUT", { url: "https://www.example.com" })
  expect((await ask(dev.admin, "preview")).url).toMatch(/^https:\/\/www\.example\.com\/news\/kopi\?/)
})

test("the script is only there in dev", async () => {
  await writeSiteFiles(SITE)
  const dev = await startDev()
  await publishPost(dev.api, "Kopi")
  const page = await (await fetch(`${dev.website}/news/kopi`)).text()
  expect(page).toContain("/_powcket/changes")
  expect(page).toContain("powcket:ready")

  const content = await contentFromDatabase({ databaseUrl: database(), files: undefined, publicUrl: undefined })
  try {
    await buildSite({ siteDir: join(folder, "site"), out: join(folder, "dist"), strict: false, content })
  } finally {
    await content.close()
  }
  const built = await readFile(join(folder, "dist/news/kopi/index.html"), "utf8")
  expect(built).toContain("<h1>Kopi</h1>")
  expect(built).not.toMatch(/_powcket|powcket:/)
})

test("powcket start and a server without a website are unchanged", async () => {
  const server = await startServer({ schema, databaseUrl: database(), port: 0 })
  try {
    const db = openDatabase(database())
    const auth = createAuth(db)
    const { session } = await auth.join({ code: (await auth.createSetupCode())!, email: "o@example.com", name: "O", password: "correct horse" })
    const token = (await auth.createToken({ name: "t", scope: "write" })).secret
    await db.close()
    const post = await (await fetch(`${server.url}/api/content/posts`, { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${token}` }, body: JSON.stringify({ title: "Kopi" }) })).json() as { data: { id: string } }
    const answer = await fetch(`${server.url}/api/preview`, {
      method: "POST",
      headers: { "content-type": "application/json", cookie: `powcket_session=${session}`, origin: server.url },
      body: JSON.stringify({ type: "posts", id: post.data.id }),
    })
    expect(((await answer.json()) as { data: unknown }).data).toEqual({ needs: "website" })
  } finally {
    await server.close()
  }
})
