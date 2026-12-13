import { expect, test } from "vitest"
import { createStore, type Store } from "../src/content/store.ts"
import { createTables, describeEachDb, type OpenDb } from "./databases.ts"
import { failure } from "./failure.ts"
import { blog } from "./fixtures.ts"

async function setUp(open: OpenDb) {
  const db = await open()
  await createTables(db, blog)
  return createStore(db, blog)
}

/** Three published posts, one draft, two authors and two tags. */
async function seed(store: Store) {
  const acme = await store.create("companies", { name: "Acme" })
  await store.publish("companies", acme.id)
  const ann = await store.create("authors", { name: "Ann", company: acme.id })
  const bob = await store.create("authors", { name: "Bob" })
  const red = await store.create("tags", { name: "red" })
  const blue = await store.create("tags", { name: "blue" })
  for (const author of [ann, bob]) await store.publish("authors", author.id)
  for (const tag of [red, blue]) await store.publish("tags", tag.id)
  const a = await store.create("posts", {
    title: "Apple 100%",
    kind: "news",
    rating: 1,
    featured: true,
    day: "2026-01-01",
    extra: { a: 1 },
    author: ann.id,
    tags: [red.id, blue.id],
  })
  const b = await store.create("posts", {
    title: "Banana_1000",
    kind: "guide",
    rating: 2.5,
    featured: false,
    day: "2026-02-01",
    author: bob.id,
    tags: [blue.id],
  })
  const c = await store.create("posts", { title: "Cherry", slug: "cherry-pie" })
  for (const post of [a, b, c]) await store.publish("posts", post.id)
  const draft = await store.create("posts", { title: "Draft" })
  return { ann, bob, red, blue, a, b, c, draft }
}

const letters = (entries: Record<string, unknown>[]) => entries.map((entry) => String(entry.title)[0]).join("")
const byTitle = { title: "asc" }

describeEachDb("query", (open) => {
  test("returns published entries by default and drafts on request", async () => {
    const store = await setUp(open)
    const { a } = await seed(store)
    await store.update("posts", a.id, { title: "Zebra" })
    expect(letters(await store.find("posts", { orderBy: byTitle }))).toBe("ABC")
    expect(letters(await store.find("posts", { orderBy: byTitle, stage: "draft" }))).toBe("BCDZ")
    expect(await store.find("posts", { where: { id: a.id } })).toEqual([
      expect.objectContaining({ title: "Apple 100%", featured: true, extra: { a: 1 }, author: { id: expect.any(String) } }),
    ])
  })

  const cases: [object, string][] = [
    [{ title: "Cherry" }, "C"],
    [{ title: { eq: "Cherry" } }, "C"],
    [{ title: { ne: "Cherry" } }, "AB"],
    [{ title: { in: ["Cherry", "Banana_1000"] } }, "BC"],
    [{ title: { notIn: ["Cherry", "Banana_1000"] } }, "A"],
    [{ title: { gt: "Banana_1000" } }, "C"],
    [{ title: { gte: "Banana_1000" } }, "BC"],
    [{ title: { lt: "Banana_1000" } }, "A"],
    [{ title: { lte: "Banana_1000" } }, "AB"],
    [{ title: { contains: "AN" } }, "B"],
    [{ title: { startsWith: "ch" } }, "C"],
    [{ title: { startsWith: "herry" } }, ""],
    [{ title: { contains: "100%" } }, "A"],
    [{ title: { contains: "a_1" } }, "B"],
    [{ title: { contains: "e_1" } }, ""],
    [{ title: { contains: "\\" } }, ""],
    [{ slug: "cherry-pie" }, "C"],
    [{ kind: "news" }, "A"],
    [{ kind: null }, "C"],
    [{ kind: { isNull: true } }, "C"],
    [{ kind: { isNull: false } }, "AB"],
    [{ kind: { eq: null } }, "C"],
    [{ kind: { ne: null } }, "AB"],
    [{ kind: { ne: "news" } }, "BC"],
    [{ kind: { notIn: ["news"] } }, "BC"],
    [{ NOT: { kind: "news" } }, "BC"],
    [{ NOT: { kind: { ne: "news" } } }, "A"],
    [{ NOT: { rating: { gt: 1 } } }, "AC"],
    [{ rating: 2.5 }, "B"],
    [{ rating: { gte: 1, lt: 2 } }, "A"],
    [{ rating: { in: [1, 2.5] } }, "AB"],
    [{ featured: true }, "A"],
    [{ featured: false }, "B"],
    [{ featured: { ne: true } }, "BC"],
    [{ day: "2026-01-01" }, "A"],
    [{ day: { gt: "2026-01-01T00:00:00+00:00" } }, "B"],
    [{ day: { lte: "2026-02-01T07:00:00+07:00" } }, "AB"],
    [{ createdAt: { gt: "2020-01-01" } }, "ABC"],
    [{ publishedAt: null }, ""],
    [{ extra: { isNull: false } }, "A"],
    [{ cover: { isNull: true } }, "ABC"],
    [{ author: null }, "C"],
    [{ author: { name: "Ann" } }, "A"],
    [{ author: {} }, "AB"],
    [{ NOT: { author: { name: "Ann" } } }, "BC"],
    [{ author: { company: { name: "Acme" } } }, "A"],
    [{ tags: { name: "blue" } }, "AB"],
    [{ tags: { name: "red" } }, "A"],
    [{ NOT: { tags: {} } }, "C"],
    [{ title: { in: [] } }, ""],
    [{ title: { notIn: [] } }, "ABC"],
    [{ OR: [] }, ""],
    [{ AND: [] }, "ABC"],
    [{}, "ABC"],
    [{ OR: [{ kind: "news" }, { title: "Cherry" }] }, "AC"],
    [{ AND: [{ kind: "news" }, { title: "Cherry" }] }, ""],
    [{ kind: "news", rating: 2.5 }, ""],
  ]
  test("where", async () => {
    const store = await setUp(open)
    await seed(store)
    const actual: typeof cases = []
    for (const [where] of cases) actual.push([where, letters(await store.find("posts", { where, orderBy: byTitle }))])
    expect(actual).toEqual(cases)
  })

  test("filters a relation by id", async () => {
    const store = await setUp(open)
    const { ann } = await seed(store)
    expect(letters(await store.find("posts", { where: { author: ann.id } }))).toBe("A")
    expect(letters(await store.find("posts", { where: { author: { id: ann.id } } }))).toBe("A")
  })

  test("an empty list of blocks counts as null", async () => {
    const store = await setUp(open)
    await store.create("pages", { title: "never set" })
    await store.create("pages", { title: "cleared", body: [] })
    await store.create("pages", { title: "filled", body: [{ type: "hero" }] })
    const count = (isNull: boolean) => store.count("pages", { where: { body: { isNull } }, stage: "draft" })
    expect([await count(true), await count(false)]).toEqual([2, 1])
  })

  test("published relation filters ignore the target's draft values", async () => {
    const store = await setUp(open)
    const { ann } = await seed(store)
    await store.update("authors", ann.id, { name: "Zed" })
    const find = (name: string, stage: string) => store.find("posts", { where: { author: { name } }, stage })
    expect(letters(await find("Zed", "published"))).toBe("")
    expect(letters(await find("Ann", "published"))).toBe("A")
    expect(letters(await find("Zed", "draft"))).toBe("A")
  })

  test("sorts empty values last in both directions", async () => {
    const store = await setUp(open)
    await seed(store)
    expect(letters(await store.find("posts", { orderBy: { rating: "asc" } }))).toBe("ABC")
    expect(letters(await store.find("posts", { orderBy: { rating: "desc" } }))).toBe("BAC")
    expect(letters(await store.find("posts", { orderBy: [{ featured: "asc" }, { title: "desc" }] }))).toBe("BAC")
  })

  test("pages through equal values without repeats", async () => {
    const store = await setUp(open)
    for (let n = 0; n < 5; n++) await store.create("pages", { title: "same" })
    const ids: string[] = []
    for (const offset of [0, 2, 4]) {
      const page = await store.find("pages", { orderBy: byTitle, limit: 2, offset, stage: "draft" })
      ids.push(...page.map((entry) => entry.id))
    }
    expect(new Set(ids).size).toBe(5)
  })

  test("returns the newest entries first by default", async () => {
    const store = await setUp(open)
    for (const title of ["1", "2", "3"]) {
      await store.create("pages", { title })
      await new Promise((resolve) => setTimeout(resolve, 3))
    }
    expect(letters(await store.find("pages", { stage: "draft" }))).toBe("321")
  })

  test("count ignores limit and returns a number", async () => {
    const store = await setUp(open)
    await seed(store)
    expect(await store.count("posts", { limit: 1 })).toBe(3)
    expect(await store.count("posts", { where: { kind: "news" } })).toBe(1)
    expect(await store.count("posts", undefined)).toBe(3)
  })

  test("getSingleton is null until published, and returns the draft on request", async () => {
    const store = await setUp(open)
    expect(await store.getSingleton("siteSettings", { stage: "draft" })).toBeNull()
    await store.updateSingleton("siteSettings", { name: "Bakery" })
    expect(await store.getSingleton("siteSettings", {})).toBeNull()
    expect(await store.getSingleton("siteSettings", { stage: "draft" })).toMatchObject({ name: "Bakery" })
    await store.publish("siteSettings", "singleton")
    expect(await store.getSingleton("siteSettings", undefined)).toMatchObject({ name: "Bakery" })
    expect((await failure(store.getSingleton("posts", {}))).code).toBe("not_found")
    expect((await failure(store.find("siteSettings", {}))).code).toBe("not_found")
  })
})

// These fail before reaching the database, so one database is enough.
const deep = (levels: number): object => (levels === 1 ? { title: "x" } : { NOT: deep(levels - 1) })
const rejected: [unknown, string][] = [
  [{ where: { titel: "x" } }, "where.titel"],
  [{ where: { __proto__x: "x" } }, "where.__proto__x"],
  [{ where: { AND: [{ titel: "x" }] } }, "where.AND.0.titel"],
  [{ where: { OR: { title: "x" } } }, "where.OR"],
  [{ where: { NOT: [] } }, "where.NOT"],
  [{ where: { author: { nam: "x" } } }, "where.author.nam"],
  [{ where: { author: 5 } }, "where.author"],
  [{ where: { tags: "x" } }, "where.tags"],
  [{ where: { title: { equals: "x" } } }, "where.title.equals"],
  [{ where: { title: {} } }, "where.title"],
  [{ where: { title: 5 } }, "where.title"],
  [{ where: { title: "\u0000" } }, "where.title"],
  [{ where: { title: ["x"] } }, "where.title"],
  [{ where: { title: { in: ["x", null] } } }, "where.title.in"],
  [{ where: { title: { in: "x" } } }, "where.title.in"],
  [{ where: { title: { gt: null } } }, "where.title.gt"],
  [{ where: { title: { contains: "x".repeat(1001) } } }, "where.title.contains"],
  [{ where: { rating: "1" } }, "where.rating"],
  [{ where: { rating: { contains: "1" } } }, "where.rating.contains"],
  [{ where: { featured: { gt: false } } }, "where.featured.gt"],
  [{ where: { day: "soon" } }, "where.day"],
  [{ where: { extra: { a: 1 } } }, "where.extra.a"],
  [{ where: { extra: { isNull: "yes" } } }, "where.extra.isNull"],
  [{ where: { stage: "draft" } }, "where.stage"],
  [{ where: deep(6) }, "where.NOT.NOT.NOT.NOT.NOT"],
  [{ where: { OR: Array.from({ length: 101 }, () => ({ title: "x" })) } }, "where"],
  [{ where: { title: { in: Array.from({ length: 10_001 }, (_, n) => `${n}`) } } }, "where"],
  [{ where: [] }, "where"],
  [{ limit: 0 }, "limit"],
  [{ limit: 501 }, "limit"],
  [{ limit: 1.5 }, "limit"],
  [{ limit: "5" }, "limit"],
  [{ offset: -1 }, "offset"],
  [{ offset: 1e300 }, "offset"],
  [{ stage: "live" }, "stage"],
  [{ status: "changed" }, "status"],
  [{ stage: "published", status: "changed" }, "status"],
  [{ stage: "draft", status: "live" }, "status"],
  [{ orderBy: { body: "asc" } }, "orderBy.body"],
  [{ orderBy: { extra: "asc" } }, "orderBy.extra"],
  [{ orderBy: { title: "up" } }, "orderBy.title"],
  [{ orderBy: "title" }, "orderBy"],
  [{ wher: {} }, "wher"],
  ["x", "query"],
]
describeEachDb("query errors", (open) => {
  test("rejects mistakes with bad_query and the path", async () => {
    const store = await setUp(open)
    for (const [query, path] of rejected)
      expect([query, await failure(store.find("posts", query))]).toEqual([query, { code: "bad_query", paths: [path] }])
  })

  test("accepts queries right at the limits", async () => {
    const store = await setUp(open)
    await store.find("posts", { where: deep(5), limit: 500 })
    await store.find("posts", { where: { OR: Array.from({ length: 100 }, () => ({ title: "x" })) } })
    await store.find("posts", { where: { title: { in: Array.from({ length: 10_000 }, (_, n) => `${n}`) } } })
  })
})
