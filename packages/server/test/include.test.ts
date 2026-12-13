import type { LogEvent } from "kysely"
import { expect, test } from "vitest"
import { createStore } from "../src/content/store.ts"
import { createTables, describeEachDb, type OpenDb } from "./databases.ts"
import { failure } from "./failure.ts"
import { blog, insertFile } from "./fixtures.ts"

async function setUp(open: OpenDb, log?: (event: LogEvent) => void) {
  const db = await open({ log })
  await createTables(db, blog)
  const store = createStore(db, blog)
  const publishNew = async (entity: string, data: object) => {
    const { id } = await store.create(entity, data)
    await store.publish(entity, id)
    return id
  }
  return { db, store, publishNew }
}

describeEachDb("include", (open) => {
  test("includes one, many in order, and nested relations", async () => {
    const { db, store, publishNew } = await setUp(open)
    await insertFile(db, "m1")
    const company = await publishNew("companies", { name: "Acme" })
    const author = await publishNew("authors", { name: "Ann", company })
    const red = await publishNew("tags", { name: "red" })
    const blue = await publishNew("tags", { name: "blue" })
    await publishNew("posts", { title: "Hi", author, tags: [red, blue], cover: "m1" })
    const include = { author: { include: { company: true } }, tags: true, cover: true }
    const [post] = await store.find("posts", { include })
    expect(post).toMatchObject({
      author: { id: author, name: "Ann", company: { id: company, name: "Acme" }, favourites: [] },
      tags: [
        { id: red, name: "red" },
        { id: blue, name: "blue" },
      ],
      cover: { id: "m1", name: "A photo.png" },
    })
    const [plain] = await store.find("posts", {})
    expect(plain).toMatchObject({ author: { id: author }, tags: [{ id: red }, { id: blue }] })
  })

  test("includes relations inside blocks", async () => {
    const { store, publishNew } = await setUp(open)
    const ann = await publishNew("authors", { name: "Ann" })
    const post = await publishNew("posts", { title: "Hi" })
    await publishNew("pages", {
      body: [
        { type: "hero", id: "h", heading: "x" },
        { type: "quote", id: "q1", by: ann, related: [post] },
        { type: "quote", id: "q2" },
      ],
    })
    const [page] = await store.find("pages", { include: { body: true } })
    expect(page!.body).toMatchObject([
      { type: "hero", heading: "x" },
      { type: "quote", by: { id: ann, name: "Ann" }, related: [{ id: post, title: "Hi" }] },
      { type: "quote", by: null, related: [] },
    ])
  })

  test("an unpublished target is null in published reads and present in draft reads", async () => {
    const { store, publishNew } = await setUp(open)
    const author = (await store.create("authors", { name: "Secret" })).id
    const tag = (await store.create("tags", { name: "hidden" })).id
    await publishNew("posts", { title: "Hi", author, tags: [tag] })
    await publishNew("pages", { body: [{ type: "quote", by: author }] })
    const include = { author: true, tags: true }
    expect((await store.find("posts", { include }))[0]).toMatchObject({ author: null, tags: [] })
    expect((await store.find("posts", { include, stage: "draft" }))[0]).toMatchObject({
      author: { name: "Secret" },
      tags: [{ name: "hidden" }],
    })
    const [page] = await store.find("pages", { include: { body: true } })
    expect(page!.body).toMatchObject([{ by: null }])
  })

  test("published reads include the target's published values, not its draft", async () => {
    const { store, publishNew } = await setUp(open)
    const author = await publishNew("authors", { name: "Ann" })
    await publishNew("posts", { title: "Hi", author })
    await store.update("authors", author, { name: "Zed" })
    expect((await store.find("posts", { include: { author: true } }))[0]).toMatchObject({ author: { name: "Ann" } })
  })

  test("a deleted target is null, or dropped from a list", async () => {
    const { store, publishNew } = await setUp(open)
    const author = await publishNew("authors", { name: "Ann" })
    const red = await publishNew("tags", { name: "red" })
    const blue = await publishNew("tags", { name: "blue" })
    await publishNew("posts", { title: "Hi", author, tags: [red, blue] })
    await store.delete("authors", author)
    await store.delete("tags", red)
    const [post] = await store.find("posts", { include: { author: true, tags: true } })
    expect(post).toMatchObject({ author: null, tags: [{ name: "blue" }] })
  })

  test("circular includes stop at the requested depth", async () => {
    const { store, publishNew } = await setUp(open)
    const author = await publishNew("authors", { name: "Ann" })
    const post = await publishNew("posts", { title: "Hi", author })
    await store.update("authors", author, { favourites: [post] })
    await store.publish("authors", author)
    const include = { author: { include: { favourites: { include: { author: true } } } } }
    const [found] = await store.find("posts", { include })
    expect(found).toMatchObject({
      author: { favourites: [{ title: "Hi", author: { name: "Ann", favourites: [{ id: post }] } }] },
    })
    expect(JSON.parse(JSON.stringify(found))).toEqual(found)
  })

  test("reports the published version of included drafts", async () => {
    const { store, publishNew } = await setUp(open)
    const ann = await publishNew("authors", { name: "Ann" })
    const red = await publishNew("tags", { name: "red" })
    const blue = await store.create("tags", { name: "blue" })
    await store.update("authors", ann, { name: "Ann B" })
    await publishNew("posts", { title: "Hi", author: ann, tags: [red, blue.id] })
    const include = { author: true, tags: true }
    const [post] = await store.find("posts", { include, stage: "draft" })
    expect(post!.author).toMatchObject({ id: ann, version: 2, publishedVersion: 1 })
    expect(post!.tags).toMatchObject([
      { id: red, publishedVersion: 1 },
      { id: blue.id, publishedVersion: null },
    ])
    const [live] = await store.find("posts", { include })
    expect(live!.author).not.toHaveProperty("publishedVersion")
  })

  test("works for singletons", async () => {
    const { store, publishNew } = await setUp(open)
    const home = await publishNew("pages", { title: "Home" })
    await store.updateSingleton("siteSettings", { name: "Bakery", home })
    const found = await store.getSingleton("siteSettings", { include: { home: true }, stage: "draft" })
    expect(found).toMatchObject({ home: { title: "Home" } })
  })

  test("uses the same number of queries for 1 row and 20 rows", async () => {
    let queries = 0
    const { store, publishNew } = await setUp(open, () => queries++)
    for (let n = 0; n < 20; n++) {
      const author = await publishNew("authors", { name: `Author ${n}` })
      const tag = await publishNew("tags", { name: `tag ${n}` })
      await publishNew("posts", { title: `Post ${n}`, author, tags: [tag] })
    }
    const countFor = async (limit: number) => {
      queries = 0
      expect(await store.find("posts", { limit, include: { author: true, tags: true } })).toHaveLength(limit)
      return queries
    }
    const single = await countFor(1)
    expect(single).toBeGreaterThan(1)
    expect(await countFor(20)).toBe(single)
  })

  test("refuses nested includes that would return an enormous answer", async () => {
    const { store } = await setUp(open)
    // Every author likes every post and every post has an author, so each level multiplies.
    const ids: string[] = []
    const author = await store.create("authors", { name: "Ann" })
    for (let n = 0; n < 150; n++) ids.push((await store.create("posts", { title: `${n}`, author: author.id })).id)
    await store.update("authors", author.id, { favourites: ids })
    const include = { author: { include: { favourites: { include: { author: true } } } } }
    const find = (limit: number) => store.find("posts", { include, limit, stage: "draft" })
    expect(await find(50)).toHaveLength(50) // 50 x (1 + 150 x 2) = 15,050 included entries
    expect(await failure(find(100))).toEqual({ code: "bad_query", paths: ["include"] }) // 30,100
  })

  test("counts entries included inside blocks too", async () => {
    const { store } = await setUp(open)
    const ids: string[] = []
    for (let n = 0; n < 150; n++) ids.push((await store.create("posts", { title: `${n}` })).id)
    const body = Array.from({ length: 140 }, () => ({ type: "quote", related: ids }))
    await store.create("pages", { body })
    const query = { include: { body: true }, stage: "draft" }
    expect(await failure(store.find("pages", query))).toEqual({ code: "bad_query", paths: ["include"] })
  })

  test("rejects mistakes with the path", async () => {
    const { store } = await setUp(open)
    const tooDeep = {
      author: { include: { favourites: { include: { author: { include: { company: true } } } } } },
    }
    const cases: [unknown, string][] = [
      [{ title: true }, "include.title"],
      [{ nope: true }, "include.nope"],
      [{ author: false }, "include.author"],
      [{ author: { includ: {} } }, "include.author.includ"],
      [{ author: { include: { nope: true } } }, "include.author.include.nope"],
      [{ cover: { include: {} } }, "include.cover"],
      [tooDeep, "include.author.include.favourites.include.author.include"],
      ["author", "include"],
    ]
    for (const [include, path] of cases)
      expect([include, await failure(store.find("posts", { include }))]).toEqual([
        include,
        { code: "bad_query", paths: [path] },
      ])
  })
})
