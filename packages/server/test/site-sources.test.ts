import { serve } from "@hono/node-server"
import type { AddressInfo } from "node:net"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { expect, onTestFinished, test } from "vitest"
import { createAuthTables } from "../src/auth/tables.ts"
import { openDatabase } from "../src/db/open.ts"
import { contentFromDatabase, contentFromServer, contentFromStore, isLocalFile, type SiteContent } from "../src/site/sources.ts"
import { openContentApp, type ContentApp } from "./access.ts"
import { describeEachDb, dump } from "./databases.ts"
import { blog, blogSchema } from "./fixtures.ts"

/** Some live content, one entry that is only a draft, and one whose draft is newer than what is live. */
async function addContent({ store }: Pick<ContentApp, "store">) {
  const author = await store.create("authors", { name: "Aisyah" })
  await store.publish("authors", author.id)
  for (const [title, kind] of [["Kopi", "news"], ["Teh", "guide"], ["Milo", "news"]] as const) {
    const post = await store.create("posts", { title, kind, author: author.id })
    await store.publish("posts", post.id)
  }
  await store.create("posts", { title: "Secret", kind: "news" })
  const changed = await store.create("posts", { title: "Before", kind: "news", author: author.id })
  await store.publish("posts", changed.id)
  await store.update("posts", changed.id, { title: "After" })
  const home = await store.create("pages", { title: "Home", body: [{ type: "quote", text: "So", by: author.id }] })
  await store.publish("pages", home.id)
  await store.updateSingleton("siteSettings", { name: "Kopi & Co", home: home.id })
  await store.publish("siteSettings", "singleton")
}

/** Serves an app over HTTP, as `powcket dev` does. */
async function served(app: ContentApp["app"]): Promise<string> {
  const server = serve({ fetch: app.fetch, port: 0, hostname: "127.0.0.1" })
  await new Promise((resolve) => server.once("listening", resolve))
  onTestFinished(() => new Promise<void>((resolve) => server.close(() => resolve())))
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`
}

const query = { where: { kind: "news" }, orderBy: { title: "asc" as const }, limit: 10, offset: 0, include: { author: true as const } }

describeEachDb("content for a website", (open) => {
  test("is the same from the database and from a server, and only what is live", async () => {
    const db = await open()
    const app = await openContentApp(db, blogSchema)
    await addContent(app)
    const fromStore = contentFromStore({ store: app.store, schema: blog, stage: "published", filesBase: "http://127.0.0.1", storage: app.files.storage })
    const fromServer = await contentFromServer(await served(app.app), app.tokens.read)
    const both = [fromStore, fromServer] as SiteContent[]

    const lists = await Promise.all(both.map((content) => content.source.find("posts", query)))
    expect(lists[0]!.map((post) => [post.title, (post.author as { name: string }).name])).toEqual([
      ["Before", "Aisyah"],
      ["Kopi", "Aisyah"],
      ["Milo", "Aisyah"],
    ])
    expect(lists[1]).toEqual(lists[0])

    const include = { home: { include: { body: true } } } as const
    const settings = await Promise.all(both.map((content) => content.source.singleton("siteSettings", include)))
    expect(settings[0]).toMatchObject({ name: "Kopi & Co", home: { title: "Home", body: [{ type: "quote", text: "So", by: { name: "Aisyah" } }] } })
    expect(settings[1]).toEqual(settings[0])
    expect([...fromServer.schema.entities.keys()]).toEqual([...blog.entities.keys()])
  })
})

test("a server that doesn't take the token says so", async () => {
  const app = await openContentApp(openDatabase(":memory:"), blogSchema)
  const url = await served(app.app)
  await expect(contentFromServer(url, "pk_wrong")).rejects.toThrow(`${url} didn't accept the token in POWCKET_TOKEN.`)
})

test("a database is read and never changed", async () => {
  const folder = await mkdtemp(join(tmpdir(), "powcket-sources-"))
  onTestFinished(() => rm(folder, { recursive: true, force: true, maxRetries: 10 }))
  const file = join(folder, "data.db")
  const db = openDatabase(file)
  await addContent(await openContentApp(db, blogSchema))
  const before = await dump(db)
  await db.close()

  const content = await contentFromDatabase({ databaseUrl: file, files: undefined, publicUrl: undefined })
  expect((await content.source.find("posts", query)).map((post) => post.title)).toEqual(["Before", "Kopi", "Milo"])
  await content.close()

  const after = openDatabase(file)
  expect(await dump(after)).toEqual(before)
  await after.close()
})

test("a database without content types", async () => {
  const folder = await mkdtemp(join(tmpdir(), "powcket-sources-"))
  onTestFinished(() => rm(folder, { recursive: true, force: true, maxRetries: 10 }))
  const file = join(folder, "data.db")
  // A database that a server opened, before it had content types.
  const db = openDatabase(file)
  await createAuthTables(db)
  await db.close()
  await expect(contentFromDatabase({ databaseUrl: file, files: undefined, publicUrl: undefined })).rejects.toThrow(
    "This database has no content types yet. Run `powcket dev` first.",
  )
})

test("files that only this computer can reach", () => {
  for (const url of ["http://127.0.0.1/files/a/b.png", "http://localhost:4000/files/a", "http://[::1]/x", "http://kopi.localhost/x", "/files/a/b.png"]) expect([url, isLocalFile(url)]).toEqual([url, true])
  for (const url of ["https://cms.example.com/files/a/b.png", "https://files.example.com/a"]) expect([url, isLocalFile(url)]).toEqual([url, false])
})
