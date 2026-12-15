import { serve } from "@hono/node-server"
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises"
import type { AddressInfo } from "node:net"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { describe, expect, onTestFinished, test } from "vitest"
import type { MediaFile } from "@powcket/schema"
import { runCli } from "../src/cli.ts"
import { openDatabase } from "../src/db/open.ts"
import { buildSite } from "../src/site/build.ts"
import { openOutput } from "../src/site/output.ts"
import { formatProblem } from "../src/site/problems.ts"
import { contentFromServer, contentFromStore, type SiteContent } from "../src/site/sources.ts"
import { openContentApp, type ContentApp } from "./access.ts"
import { describeEachDb } from "./databases.ts"
import { blog, blogSchema } from "./fixtures.ts"
import { fakeSource, type Content } from "./site.ts"

const SITE = { name: "Kopi", url: "https://www.example.com", timezone: "Asia/Kuala_Lumpur" }
const bike = new Uint8Array([137, 80, 78, 71, 1, 2, 3])
const cover: MediaFile = { id: "f1", url: "https://files.example.com/files/f1/bike.png", name: "bike.png", type: "image/png", size: bike.length, width: 2, height: 2, alt: "A bike" }
const post = (slug: string | null, more: Record<string, unknown> = {}) => ({
  id: `p-${slug}`,
  title: `Post ${slug}`,
  slug,
  cover: null,
  createdAt: "2026-12-01T00:00:00.000Z",
  updatedAt: "2026-12-02T00:00:00.000Z",
  publishedAt: "2026-12-03T00:00:00.000Z",
  ...more,
})
const NEWS = `<pw-page each="post in posts" title="{post.title}" description="d"><h1>{post.title}</h1><img src="{post.cover}"></pw-page>`

/** A project folder with a website in `site` and the given files. Returns the folder. */
async function project(files: Record<string, string | Uint8Array>, site: Record<string, unknown> = SITE): Promise<string> {
  const folder = await mkdtemp(join(tmpdir(), "powcket-build-"))
  onTestFinished(() => rm(folder, { recursive: true, force: true, maxRetries: 10 }))
  const all = { "site.json": JSON.stringify(site), "pages/index.html": `<pw-page title="Home" description="d"><h1>Home</h1></pw-page>`, ...files }
  for (const [path, content] of Object.entries(all)) {
    await mkdir(dirname(join(folder, "site", path)), { recursive: true })
    await writeFile(join(folder, "site", path), content)
  }
  return folder
}

/** Content from plain objects, with files from `stored`. */
function fakeContent(content: Content, stored: Record<string, Uint8Array> = {}, opened: string[] = []): SiteContent {
  return {
    schema: blog,
    source: fakeSource(content),
    async openFile(file) {
      opened.push(file.id)
      const bytes = stored[file.id]
      return bytes ? new Blob([bytes as Uint8Array<ArrayBuffer>]).stream() : null
    },
    close: async () => {},
  }
}

const build = (folder: string, content: SiteContent, strict = false, signal?: AbortSignal) =>
  buildSite({ siteDir: join(folder, "site"), out: join(folder, "dist"), strict, content, signal })

/** Every file under a folder, with /, sorted. */
async function list(dir: string): Promise<string[]> {
  const entries = await readdir(dir, { recursive: true, withFileTypes: true })
  return entries
    .filter((entry) => entry.isFile())
    .map((entry) => join(entry.parentPath, entry.name).slice(dir.length + 1).replaceAll("\\", "/"))
    .sort()
}
const read = (folder: string, path: string) => readFile(join(folder, "dist", path), "utf8")
const problemsOf = async (promise: Promise<unknown>) => {
  const error = (await promise.then(() => undefined, (error: unknown) => error)) as { problems?: Parameters<typeof formatProblem>[0][]; message: string }
  return error.problems ? error.problems.map(formatProblem) : [error.message]
}

describe("the output", () => {
  test("has every page, script, file in public and the styles", async () => {
    const svg = new Uint8Array([60, 115, 118, 103, 62, 0, 255])
    const folder = await project({
      "pages/about.html": `<pw-page title="About" description="d"><h1>About</h1></pw-page>`,
      "pages/404.html": `<pw-page title="Not found"><h1>Gone</h1></pw-page>`,
      "pages/news/[slug].html": NEWS,
      "styles.css": "h1 { color: red }\r\n",
      "scripts/menu.js": "console.log('{}')\r\n",
      "public/favicon.svg": svg,
      "public/fonts/a.woff2": svg,
    })
    const result = await build(folder, fakeContent({ collections: { posts: [post("kopi"), post("咖啡")] } }))
    expect(result.pages).toBe(5)
    expect(result.warnings).toEqual([])
    expect(await list(join(folder, "dist"))).toEqual([
      ".powcket-build",
      "404.html",
      "about/index.html",
      "favicon.svg",
      "fonts/a.woff2",
      "index.html",
      "news/kopi/index.html",
      "news/咖啡/index.html",
      "robots.txt",
      "scripts/menu.js",
      "sitemap.xml",
      "styles.css",
    ])
    expect(await readFile(join(folder, "dist/favicon.svg"))).toEqual(Buffer.from(svg))
    expect(await read(folder, "scripts/menu.js")).toBe("console.log('{}')\r\n")
    expect(await read(folder, "styles.css")).toBe("h1 { color: red }\r\n")
    expect(await read(folder, "robots.txt")).toContain("Sitemap: https://www.example.com/sitemap.xml")
    expect(await read(folder, "sitemap.xml")).toContain("<loc>https://www.example.com/news/%E5%92%96%E5%95%A1</loc>")
    expect(await read(folder, "sitemap.xml")).not.toContain("404")
  })

  test("robots.txt in public replaces powcket's", async () => {
    const folder = await project({ "public/robots.txt": "User-agent: *\nDisallow: /secret\n" })
    await build(folder, fakeContent({}))
    expect(await read(folder, "robots.txt")).toBe("User-agent: *\nDisallow: /secret\n")
  })

  test("a folder that isn't powcket's is left alone", async () => {
    const folder = await project({})
    await mkdir(join(folder, "dist"))
    await writeFile(join(folder, "dist", "keep.txt"), "mine")
    expect(await problemsOf(build(folder, fakeContent({})))).toEqual([
      `${join(folder, "dist")} isn't empty and wasn't made by powcket, so it was left alone. Choose another folder with --out.`,
    ])
    expect(await list(join(folder, "dist"))).toEqual(["keep.txt"])
  })

  test("an earlier build is replaced", async () => {
    const folder = await project({ "pages/about.html": `<pw-page title="About" description="d"><h1>a</h1></pw-page>` })
    await build(folder, fakeContent({}))
    await rm(join(folder, "site/pages/about.html"))
    await build(folder, fakeContent({}))
    expect(await list(join(folder, "dist"))).not.toContain("about/index.html")
    expect((await readdir(folder)).sort()).toEqual(["dist", "site"])
  })

  test("without the website's address", async () => {
    const folder = await project({}, { name: "Kopi" })
    expect(await problemsOf(build(folder, fakeContent({})))).toEqual([
      'site/site.json:1:1  site/site.json needs "url", the address the website will have, such as https://www.example.com.',
    ])
  })
})

describe("what fails leaves the output as it was", () => {
  const failing = (after: number): SiteContent => {
    let calls = 0
    const content = fakeContent({ collections: { posts: [post("a"), post("b"), post("c")] } })
    const find = content.source.find
    return {
      ...content,
      source: {
        ...content.source,
        find: async (collection, query) => {
          if (++calls > after) throw new Error("The database went away")
          return find(collection, query)
        },
      },
    }
  }
  const files = { "pages/news/[slug].html": NEWS, "pages/list.html": `<pw-page title="L" description="d"><h1>l</h1><p pw-each="post in posts" pw-limit="1">{post.title}</p><p pw-each="post in posts" pw-limit="2">{post.title}</p></pw-page>` }

  test("a source that fails on the third read", async () => {
    const folder = await project(files)
    await build(folder, fakeContent({ collections: { posts: [post("old")] } }))
    const before = await list(join(folder, "dist"))
    await expect(build(folder, failing(2))).rejects.toThrow("The database went away")
    expect(await list(join(folder, "dist"))).toEqual(before)
    expect((await readdir(folder)).sort()).toEqual(["dist", "site"])
  })

  test("being stopped", async () => {
    const folder = await project(files)
    await build(folder, fakeContent({}))
    const before = await list(join(folder, "dist"))
    const stop = new AbortController()
    stop.abort()
    await expect(build(folder, fakeContent({ collections: { posts: [post("a")] } }), false, stop.signal)).rejects.toThrow()
    expect(await list(join(folder, "dist"))).toEqual(before)
    expect((await readdir(folder)).sort()).toEqual(["dist", "site"])
  })
})

describe("files", () => {
  test("are linked where the API has them", async () => {
    const folder = await project({ "pages/news/[slug].html": NEWS })
    await build(folder, fakeContent({ collections: { posts: [post("a", { cover })] } }))
    expect(await read(folder, "news/a/index.html")).toContain(`<img src="${cover.url}"`)
    expect(await list(join(folder, "dist"))).not.toContain("files/f1/bike.png")
  })

  test("that only this computer can reach stop the build", async () => {
    const folder = await project({ "pages/news/[slug].html": NEWS })
    const local = { ...cover, url: "http://127.0.0.1/files/f1/bike.png" }
    expect(await problemsOf(build(folder, fakeContent({ collections: { posts: [post("a", { cover: local }), post("b", { cover: local })] } })))).toEqual([
      'Images and documents would be linked to http://127.0.0.1, which only this computer can reach. Set a files domain in Settings, give --public-url, build with --url, or set "files": "copy" in site.json.',
    ])
    await build(folder, fakeContent({ collections: { posts: [post("a")] } }))
  })

  test("are copied once each, with a warning for what is too large or gone", async () => {
    const folder = await project({ "pages/news/[slug].html": NEWS }, { ...SITE, files: "copy" })
    const opened: string[] = []
    const large = { ...cover, id: "f2", url: "http://127.0.0.1/files/f2/film.mp4", name: "film.mp4", size: 26 * 1024 * 1024 }
    const gone = { ...cover, id: "f3", url: "http://127.0.0.1/files/f3/gone.png", name: "gone.png" }
    const posts = [post("a", { cover }), post("b", { cover }), post("c", { cover: large }), post("d", { cover: gone })]
    const result = await build(folder, fakeContent({ collections: { posts } }, { f1: bike, f2: bike }, opened))
    expect(await read(folder, "news/a/index.html")).toContain(`<img src="/files/f1/bike.png"`)
    expect(await read(folder, "news/b/index.html")).toContain(`<img src="/files/f1/bike.png"`)
    expect(await readFile(join(folder, "dist/files/f1/bike.png"))).toEqual(Buffer.from(bike))
    expect(opened.sort()).toEqual(["f1", "f2", "f3"])
    expect(result.warnings.map(formatProblem)).toEqual([
      "site/pages/news/[slug].html:1:1  film.mp4 is 26 MB, and Cloudflare Pages refuses files over 25 MB.",
      "site/pages/news/[slug].html:1:1  gone.png is gone from storage, so /files/f3/gone.png is missing.",
    ])
  })
})

describe("files that could run script", () => {
  // A static host sends a file by its name, so a copied x.svg or x.html would run on the website's own address.
  const logo: MediaFile = { ...cover, id: "f4", url: "https://files.example.com/files/f4/logo.svg", name: "logo.svg", type: "image/svg+xml" }
  const docx = "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
  const report: MediaFile = { ...cover, id: "f5", url: "https://files.example.com/files/f5/report.docx", name: "report.docx", type: docx }

  test("stay on powcket, while other files are copied", async () => {
    const folder = await project({ "pages/news/[slug].html": NEWS }, { ...SITE, files: "copy" })
    const opened: string[] = []
    const posts = [post("a", { cover: logo }), post("b", { cover: report })]
    const result = await build(folder, fakeContent({ collections: { posts } }, { f4: bike, f5: bike }, opened))
    expect(await read(folder, "news/a/index.html")).toContain(`<img src="https://files.example.com/files/f4/logo.svg"`)
    expect(await read(folder, "news/b/index.html")).toContain(`<img src="/files/f5/report.docx"`)
    expect(await list(join(folder, "dist"))).not.toContain("files/f4/logo.svg")
    expect(opened).toEqual(["f5"])
    expect(result.warnings).toEqual([])
  })

  test("say so when powcket only runs on this computer", async () => {
    const folder = await project({ "pages/news/[slug].html": NEWS }, { ...SITE, files: "copy" })
    const page: MediaFile = { ...cover, id: "f6", url: "http://127.0.0.1/files/f6/page.html", name: "page.html", type: "text/html" }
    const result = await build(folder, fakeContent({ collections: { posts: [post("a", { cover: page })] } }, { f6: bike }))
    expect(await list(join(folder, "dist"))).not.toContain("files/f6/page.html")
    expect(result.warnings.map(formatProblem)).toEqual([
      "site/pages/news/[slug].html:1:1  page.html could run script on the website, so it isn't copied, and its address on powcket only works on this computer. Set a files domain in Settings, or give --public-url.",
    ])
  })
})

describe("addresses", () => {
  test("old addresses get a page that sends people on", async () => {
    const folder = await project({ "pages/news/[slug].html": `<pw-page each="post in posts" title="{post.title}" description="d" redirect-from="/old/{post.title}"><h1>a</h1></pw-page>` })
    const result = await build(folder, fakeContent({ collections: { posts: [post("a", { title: "a" }), post("b", { title: "b:c" })] } }))
    expect(await read(folder, "old/a/index.html")).toContain(`<meta http-equiv="refresh" content="0; url=/news/a">`)
    expect(await list(join(folder, "dist"))).not.toContain("old/b:c/index.html")
    expect(result.warnings.map(formatProblem)).toEqual(["site/pages/news/[slug].html:1:1  /old/b:c can't be a file name on Windows, so there is no page there."])
  })

  test("an old address that isn't one, or is a page's", async () => {
    const folder = await project({ "pages/news/[slug].html": `<pw-page each="post in posts" title="{post.title}" description="d" redirect-from="{post.title}"><h1>a</h1></pw-page>` })
    expect(await problemsOf(build(folder, fakeContent({ collections: { posts: [post("a", { title: "old" }), post("b", { title: "/" })] } })))).toEqual([
      'site/pages/news/[slug].html:1:1  redirect-from has to be an address on this website, starting with /, and it is "old".',
      "site/pages/news/[slug].html:1:1  / is the address of a page, so it can't send people to /news/b.",
    ])
  })

  test("an old address copied from a browser, with %", async () => {
    const folder = await project({ "pages/news/[slug].html": `<pw-page each="post in posts" title="{post.title}" description="d" redirect-from="{post.title}"><h1>a</h1></pw-page>` })
    const result = await build(folder, fakeContent({ collections: { posts: [post("a", { title: "/%E6%97%A5%20b" }), post("b", { title: "/%E6%97%A5%" })] } }))
    expect(await read(folder, "日 b/index.html")).toContain("url=/news/a")
    expect(result.warnings.map(formatProblem)).toEqual(['site/pages/news/[slug].html:1:1  /%E6%97%A5% has a % that isn\'t part of a code, so there is no page there.'])
  })

  test("an old address from content never leaves the website's folder", async () => {
    const folder = await project({ "pages/news/[slug].html": `<pw-page each="post in posts" title="{post.title}" description="d" redirect-from="{post.title}"><h1>a</h1></pw-page>` })
    await mkdir(join(folder, "victim"))
    await writeFile(join(folder, "victim", "index.html"), "mine")
    const titles = ["/../victim", "/a/./b", "/a/%2E%2E/b"]
    expect(await problemsOf(build(folder, fakeContent({ collections: { posts: titles.map((title, n) => post(String(n), { title })) } })))).toEqual(
      titles.map((title) => `site/pages/news/[slug].html:1:1  redirect-from can't have . or .. in it, and it is "${title}".`),
    )
    expect(await readFile(join(folder, "victim", "index.html"), "utf8")).toBe("mine")
  })

  test("the output folder takes nothing outside it", async () => {
    const folder = await mkdtemp(join(tmpdir(), "powcket-output-"))
    onTestFinished(() => rm(folder, { recursive: true, force: true }))
    const output = await openOutput(join(folder, "dist"))
    const place = { file: "site/x.html", line: 1, column: 1 }
    await expect(output.write("../x/index.html", "x", place)).rejects.toThrow("../x/index.html isn't inside the website's folder.")
    await output.discard()
    expect(await readdir(folder)).toEqual([])
  })

  test("two entries with the same slug", async () => {
    const folder = await project({ "pages/news/[slug].html": NEWS })
    expect(await problemsOf(build(folder, fakeContent({ collections: { posts: [post("a"), post("a")] } })))).toEqual([
      "site/pages/news/[slug].html:1:1  Two pages would be at /news/a. Change the slug of one of them.",
    ])
  })

  test("an entry without a slug, and two that differ only in capitals", async () => {
    const folder = await project({ "pages/news/[slug].html": NEWS })
    const result = await build(folder, fakeContent({ collections: { posts: [post("a"), post(null), post("ไทย")] } }))
    expect(result.warnings.map(formatProblem)).toEqual(['site/pages/news/[slug].html:1:1  1 entry of "posts" has no slug, so it has no page.'])
    expect(await read(folder, "news/ไทย/index.html")).toContain("<h1>Post ไทย</h1>")
    expect(await problemsOf(build(folder, fakeContent({ collections: { posts: [post("About"), post("about")] } })))).toEqual([
      "site/pages/news/[slug].html:1:1  /news/About and /news/about would be the same file on Windows and macOS. Change one of their slugs.",
    ])
  })
})

/** A website built from a store and from the same app served, which have to give the same bytes. */
describeEachDb("a database and a server", (open) => {
  test("give the same website, without drafts", async () => {
    const db = await open()
    const app = await openContentApp(db, blogSchema)
    await addContent(app)
    const folder = await project({
      "pages/news/[slug].html": `<pw-page each="post in posts" title="{post.title}" description="{post.author.name}" type="article"><h1>{post.title}</h1><p>{post.author.name}</p></pw-page>`,
      "pages/list.html": `<pw-page title="All" description="d"><h1>All</h1><ul><li pw-each="post in posts" pw-sort="title">{post.title}</li></ul><b>{siteSettings.name}</b></pw-page>`,
    })
    const server = serve({ fetch: app.app.fetch, port: 0, hostname: "127.0.0.1" })
    await new Promise((resolve) => server.once("listening", resolve))
    onTestFinished(() => new Promise<void>((resolve) => server.close(() => resolve())))
    const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`

    await build(folder, contentFromStore({ store: app.store, schema: blog, stage: "published", filesBase: url, storage: app.files.storage }))
    const fromStore = await snapshot(join(folder, "dist"))
    await build(folder, await contentFromServer(url, app.tokens.read))
    expect(await snapshot(join(folder, "dist"))).toEqual(fromStore)
    const all = Object.values(fromStore).join("\n")
    expect(all).toContain("Kopi")
    expect(all).not.toMatch(/Secret|After/)
  })
})

describe("files read from a server", () => {
  /** Serves `fetch` on this computer, and gives its address and the paths it was asked for. */
  async function host(fetch: (request: Request) => Response | Promise<Response>) {
    const asked: string[] = []
    const server = serve({ fetch: (request) => (asked.push(new URL(request.url).pathname), fetch(request)), port: 0, hostname: "127.0.0.1" })
    await new Promise((resolve) => server.once("listening", resolve))
    onTestFinished(() => new Promise<void>((resolve) => server.close(() => resolve())))
    return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, asked }
  }
  const text = async (stream: ReadableStream<Uint8Array> | null) => (stream ? new Response(stream).text() : null)

  // The server's answer says where each file is, and a build can run where it reaches what the internet can't.
  test("come only from the server, or from a files domain that is the same powcket, without redirects", async () => {
    const app = await openContentApp(openDatabase(":memory:"), blogSchema)
    const record = await app.files.upload({ originalName: "a.txt", size: 2, body: new Blob(["hi"]).stream(), by: { kind: "user", id: "x" } })
    const powcket = await host(app.app.fetch)
    const id = await (await fetch(`${powcket.url}/files/check`)).text()
    const file = (url: string): MediaFile => ({ ...cover, id: record.id, url: `${url}/files/${record.id}/a.txt`, name: "a.txt", type: "text/plain" })
    const content = await contentFromServer(powcket.url, app.tokens.read)

    expect(await text(await content.openFile(file(powcket.url)))).toBe("hi")
    // A files domain is a proxy to the same powcket, which shows its id.
    const domain = await host((request) => app.app.fetch(new Request(new URL(new URL(request.url).pathname, powcket.url))))
    expect(await text(await content.openFile(file(domain.url)))).toBe("hi")

    const inside = await host(() => new Response("secret"))
    await expect(content.openFile(file(inside.url))).rejects.toThrow(`${inside.url} isn't this powcket, so files aren't read from it.`)
    expect(inside.asked).toEqual(["/files/check"])

    const elsewhere = await host((request) =>
      new URL(request.url).pathname === "/files/check" ? new Response(id) : Response.redirect(`${inside.url}/latest/meta-data`, 302),
    )
    await expect(content.openFile(file(elsewhere.url))).rejects.toThrow(`Can't read ${elsewhere.url}/files/${record.id}/a.txt`)
    await expect(content.openFile({ ...file(powcket.url), url: `${powcket.url}/api/health` })).rejects.toThrow("isn't the address of a file")
    expect(inside.asked).toEqual(["/files/check"])
  })
})

async function addContent({ store }: Pick<ContentApp, "store">) {
  const author = await store.create("authors", { name: "Aisyah" })
  await store.publish("authors", author.id)
  for (const title of ["Kopi", "Teh"]) await store.publish("posts", (await store.create("posts", { title, author: author.id })).id)
  await store.create("posts", { title: "Secret" })
  const changed = await store.create("posts", { title: "Before" })
  await store.publish("posts", changed.id)
  await store.update("posts", changed.id, { title: "After" })
  await store.updateSingleton("siteSettings", { name: "Kopi & Co" })
  await store.publish("siteSettings", "singleton")
}

async function snapshot(dir: string): Promise<Record<string, string>> {
  const files: Record<string, string> = {}
  for (const path of await list(dir)) files[path] = await readFile(join(dir, path), "latin1")
  return files
}

describe("powcket build", () => {
  async function cli(folder: string, ...args: string[]) {
    const out: string[] = []
    const error: string[] = []
    const source = args.includes("--url") ? [] : ["--database", join(folder, "data.db")]
    const code = await runCli(["build", "--schema", join(folder, "powcket.schema.ts"), ...source, "--out", join(folder, "dist"), ...args], {
      out: (text) => out.push(text),
      error: (text) => error.push(text),
      signal: new AbortController().signal,
    })
    return { code, out: out.join("\n"), error: error.join("\n") }
  }
  async function withDatabase(files: Record<string, string>) {
    const folder = await project(files)
    const db = openDatabase(join(folder, "data.db"))
    await addContent(await openContentApp(db, blogSchema))
    await db.close()
    return folder
  }

  test("builds and says so", async () => {
    const folder = await withDatabase({ "pages/about.html": `<pw-page title="About" description="d"><h1>a</h1></pw-page>` })
    const { code, out, error } = await cli(folder)
    expect([code, error]).toEqual([0, ""])
    expect(out).toMatch(new RegExp(`^Built 2 pages in \\d+\\.\\d seconds to ${join(folder, "dist").replaceAll("\\", "\\\\")}\\.$`))
  })

  test("warnings, and with --strict", async () => {
    const folder = await withDatabase({ "pages/about.html": `<pw-page title="About"><h1>a</h1></pw-page>` })
    expect(await cli(folder)).toMatchObject({ code: 0, error: "site/pages/about.html:1:1  This page has no description." })
    await rm(join(folder, "dist"), { recursive: true })
    expect(await cli(folder, "--strict")).toEqual({ code: 1, out: "", error: "site/pages/about.html:1:1  This page has no description." })
    // SQLite keeps data.db-wal and data.db-shm next to the database.
    expect((await readdir(folder)).filter((name) => !name.startsWith("data.db")).sort()).toEqual(["site"])
  })

  test("every problem at once", async () => {
    const folder = await withDatabase({ "pages/about.html": `<pw-page title="{post.title}"><h1>{nothing}</h1></pw-page>` })
    const { code, out, error } = await cli(folder)
    expect([code, out]).toEqual([1, ""])
    expect(error.split("\n")).toHaveLength(2)
  })

  test("--url can't come with --files or --public-url", async () => {
    const folder = await project({})
    const { code, error } = await cli(folder, "--url", "https://cms.example.com", "--files", "./x")
    expect(code).toBe(2)
    expect(error).toContain("--files and --public-url only work with a database. With --url, files have the addresses that server gives them.")
  })

  test("is in the help", async () => {
    const out: string[] = []
    await runCli(["--help"], { out: (text) => out.push(text), error: () => {}, signal: new AbortController().signal })
    expect(out.join("\n")).toMatch(/powcket build .*\n[\s\S]*--out <folder>[\s\S]*--strict/)
  })
})
