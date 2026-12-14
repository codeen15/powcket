import { readdirSync, readFileSync } from "node:fs"
import { afterEach, beforeEach, expect, test } from "vitest"
import { openDatabase, type Db } from "../../server/src/db/open.ts"
import { openContentApp } from "../../server/test/access.ts"
import { blogSchema } from "../../server/test/fixtures.ts"
import { createClient, PowcketError } from "../src/index.ts"

type Schema = typeof blogSchema

let db: Db
let requests: Request[]
let token: string
let cms: ReturnType<typeof createClient<Schema>>
let send: typeof fetch

beforeEach(async () => {
  db = openDatabase(":memory:")
  const { app, tokens } = await openContentApp(db, blogSchema)
  token = tokens.write
  requests = []
  send = async (input, init) => {
    const request = new Request(input, init)
    requests.push(request.clone())
    return app.request(request)
  }
  cms = createClient<Schema>({ url: "http://cms.test", token, fetch: send })
})
afterEach(() => db.close())

const failure = (promise: Promise<unknown>): Promise<any> =>
  promise.then(
    () => undefined,
    (error) => error,
  )

test("runs a collection entry's whole life", async () => {
  const ann = await cms.authors.create({ name: "Ann" })
  await cms.authors.publish(ann.id)
  const draft = await cms.posts.create({ title: "Hi", author: ann })
  expect(draft).toMatchObject({ title: "Hi", slug: "hi", publishedAt: null })
  expect(await cms.posts.find()).toEqual([])
  await cms.posts.publish(draft.id)
  const query = { where: { author: { name: "Ann" } }, include: { author: true }, limit: 5 } as const
  expect((await cms.posts.find(query))[0]?.author?.name).toBe("Ann")
  expect((await cms.posts.findOne(query))?.title).toBe("Hi")
  expect(await cms.posts.findOne({ where: { title: "No" } })).toBeNull()
  expect(await cms.posts.count()).toBe(1)
  expect(await cms.posts.count({ where: { title: "No" } })).toBe(0)
  expect((await cms.posts.update(draft.id, { title: "Yo" })).title).toBe("Yo")
  expect((await cms.posts.unpublish(draft.id)).publishedAt).toBeNull()
  expect(await cms.posts.delete(draft.id)).toBeUndefined()
  expect(await cms.posts.count({ stage: "draft" })).toBe(0)
})

test("with a preview key it reads drafts, unless a query says otherwise", async () => {
  await cms.posts.create({ title: "Draft" })
  await cms.siteSettings.update({ name: "Draft" })
  requests.length = 0
  const preview = createClient<Schema>({ url: "http://cms.test", token: "ignored", preview: token, fetch: send })
  expect(await preview.posts.find()).toMatchObject([{ title: "Draft" }])
  expect((await preview.posts.findOne({ where: { title: "Draft" } }))?.title).toBe("Draft")
  expect(await preview.posts.count()).toBe(1)
  expect((await preview.siteSettings.get())?.name).toBe("Draft")
  expect(await preview.posts.find({ where: { title: "x".repeat(3000) } })).toEqual([]) // sent in the body
  expect(await preview.posts.find({ stage: "published" })).toEqual([])
  expect(requests.map((request) => request.headers.get("authorization"))).toEqual(Array(6).fill(`Bearer ${token}`))

  requests.length = 0
  for (const key of [undefined, ""]) {
    const plain = createClient<Schema>({ url: "http://cms.test", token, preview: key, fetch: send })
    expect(await plain.posts.find()).toEqual([])
  }
  expect(requests.map((request) => request.url)).toEqual(Array(2).fill("http://cms.test/api/content/posts"))
})

test("runs a singleton's whole life", async () => {
  expect(await cms.siteSettings.get()).toBeNull()
  expect((await cms.siteSettings.update({ name: "Bakery" })).name).toBe("Bakery")
  expect(await cms.siteSettings.get()).toBeNull()
  expect((await cms.siteSettings.get({ stage: "draft" }))?.name).toBe("Bakery")
  expect((await cms.siteSettings.publish()).name).toBe("Bakery")
  expect((await cms.siteSettings.get())?.name).toBe("Bakery")
  expect((await cms.siteSettings.unpublish()).publishedAt).toBeNull()
})

test("sends the version to check on update and publish", async () => {
  const post = await cms.posts.create({ title: "A" })
  requests.length = 0
  await cms.posts.update(post.id, { title: "B" }, { version: 1 })
  await cms.posts.publish(post.id, { version: 2 })
  await cms.siteSettings.update({ name: "X" }, { version: 0 })
  await cms.siteSettings.publish({ version: 1 })
  await cms.posts.update(post.id, { title: "C" })
  await cms.posts.publish(post.id)
  const bodies = await Promise.all(requests.map((request) => request.text()))
  expect(bodies).toEqual([
    '{"title":"B","version":1}',
    '{"version":2}',
    '{"name":"X","version":0}',
    '{"version":1}',
    '{"title":"C"}',
    "",
  ])
  const error = await failure(cms.posts.update(post.id, { title: "D" }, { version: 1 }))
  expect(error).toBeInstanceOf(PowcketError)
  expect(error).toMatchObject({ status: 409, code: "stale" })
})

test("accepts every form of the options the types allow", async () => {
  const post = await cms.posts.create({ title: "A" })
  await cms.siteSettings.update({ name: "X" })
  requests.length = 0
  await cms.siteSettings.update({ name: "Y" }, undefined)
  await cms.siteSettings.publish()
  await cms.posts.update(post.id, { title: "B" }, {})
  await cms.posts.update(post.id, { title: "C" }, undefined)
  await cms.posts.publish(post.id, {})
  await cms.posts.publish(post.id, undefined)
  expect(requests.map((request) => `${request.method} ${new URL(request.url).pathname}`)).toEqual([
    "PATCH /api/singletons/siteSettings",
    "POST /api/singletons/siteSettings/publish",
    `PATCH /api/content/posts/${post.id}`,
    `PATCH /api/content/posts/${post.id}`,
    `POST /api/content/posts/${post.id}/publish`,
    `POST /api/content/posts/${post.id}/publish`,
  ])
  const bodies = await Promise.all(requests.map((request) => request.text()))
  expect(bodies).toEqual(['{"name":"Y"}', "", '{"title":"B"}', '{"title":"C"}', "", ""])
  // Forwarding an optional version that isn't set also works.
  const version: number | undefined = undefined
  await cms.posts.update(post.id, { title: "D" }, { version })
  await cms.posts.publish(post.id, { version })
})

test("an empty object or undefined is still taken for a missing id", async () => {
  for (const call of [
    (cms.posts as any).publish({}),
    (cms.posts as any).publish(undefined),
    (cms.posts as any).update({}, { title: "x" }),
  ])
    expect(await failure(call)).toBeInstanceOf(TypeError)
})

test("accepts Date values in data and filters", async () => {
  const day = new Date("2026-01-02T03:04:05Z")
  const post = await cms.posts.create({ title: "Hi", day })
  expect(post.day).toBe(day.toISOString())
  expect(await cms.posts.count({ where: { day }, stage: "draft" })).toBe(1)
  expect(await cms.posts.count({ where: { day: { gt: day } }, stage: "draft" })).toBe(0)
})

test.each<[string, object]>([
  ["where.slug", { slug: undefined }],
  ["where.title.contains", { title: { contains: undefined } }],
  ["where.author.name", { author: { name: undefined } }],
  ["where.OR.1.slug", { OR: [{ slug: "x" }, { slug: undefined }] }],
  ["where.rating", { rating: NaN }],
  ["where.day.lt", { day: { lt: new Date("nonsense") } }],
])("refuses a filter with no usable value at %s", async (path, where) => {
  for (const call of [cms.posts.findOne({ where }), cms.posts.find({ where }), cms.posts.count({ where })]) {
    const error = await failure(call)
    expect(error).toBeInstanceOf(TypeError)
    expect(error.message).toContain(`"${path}"`)
  }
  expect(requests).toHaveLength(0)
})

test("leaves out undefined data, and refuses values JSON would turn into null", async () => {
  const post = await cms.posts.create({ title: "Hi", rating: undefined })
  expect((await cms.posts.update(post.id, { title: undefined, rating: 3 })).title).toBe("Hi")
  const before = requests.length
  expect(await failure(cms.posts.update(post.id, { rating: NaN }))).toBeInstanceOf(TypeError)
  expect(await failure(cms.posts.update(post.id, { day: new Date("nonsense") }))).toBeInstanceOf(TypeError)
  expect(requests).toHaveLength(before)
})

test("sends long queries in the body, so hundreds of ids work", async () => {
  const post = await cms.posts.create({ title: "Hi" })
  const ids = [...Array.from({ length: 499 }, () => crypto.randomUUID()), post.id]
  const query = { where: { id: { in: ids } }, stage: "draft" } as const
  requests.length = 0
  expect(await cms.posts.find(query)).toHaveLength(1)
  expect(await cms.posts.count(query)).toBe(1)
  expect((await cms.posts.findOne(query))?.id).toBe(post.id)
  await cms.posts.find({ stage: "draft" })
  expect(requests.map((request) => request.method)).toEqual(["POST", "POST", "POST", "GET"])
})

test("refuses a missing id instead of changing something else", async () => {
  for (const id of [undefined, null, "", {}] as any[])
    for (const call of [
      cms.posts.update(id, { title: "x" }),
      cms.posts.delete(id),
      cms.posts.publish(id),
      cms.posts.unpublish(id),
    ])
      expect(await failure(call)).toBeInstanceOf(TypeError)
  expect(await failure((cms.posts as any).delete())).toBeInstanceOf(TypeError)
  expect(requests).toHaveLength(0)
})

test("turns API errors into a PowcketError", async () => {
  const error = await failure(cms.posts.create({ titel: "x" } as any))
  expect(error).toBeInstanceOf(PowcketError)
  expect(error).toMatchObject({ status: 422, code: "invalid", issues: [{ path: "titel" }] })
  expect(error.message).toContain("titel")
})

test("turns a response that isn't from powcket into a PowcketError", async () => {
  for (const [body, status] of [["<h1>Bad gateway</h1>", 502], ["<h1>Hello</h1>", 200], ["null", 200], ["5", 200], ["{}", 500]] as const) {
    const other = createClient<Schema>({ url: "http://cms.test", fetch: async () => new Response(body, { status }) })
    expect(await failure(other.posts.find())).toMatchObject({ name: "PowcketError", status, code: "bad_response" })
  }
})

test("can be returned from an async function", async () => {
  expect(await Promise.resolve(cms)).toBe(cms)
  expect(cms.posts).toBe(cms.posts)
})

test("accepts an address with or without a path and trailing slash", async () => {
  for (const url of ["http://cms.test", "http://cms.test/", "http://cms.test/cms", "http://cms.test/cms/"]) {
    let called = ""
    const fake: typeof fetch = async (input) => {
      called = String(input)
      return Response.json({ data: 0 })
    }
    await createClient<Schema>({ url, fetch: fake }).posts.count()
    expect(called).toBe(`${url.replace(/\/$/, "")}/api/content/posts/count`)
  }
})

test("sends the token only when there is one", async () => {
  await cms.posts.find()
  const error = await failure(createClient<Schema>({ url: "http://cms.test", fetch: send }).posts.find())
  expect(error).toMatchObject({ name: "PowcketError", status: 401, code: "unauthorized" })
  expect(requests.map((request) => request.headers.get("authorization"))).toEqual([`Bearer ${token}`, null])
})

test("has no runtime dependencies, besides React in the optional ./react entry", () => {
  const folder = new URL("../src/", import.meta.url)
  const imports = readdirSync(folder).flatMap((file) =>
    [...readFileSync(new URL(file, folder), "utf8").matchAll(/^(import|export) (type )?.*from "(.+)"/gm)].map((m) => ({
      typeOnly: m[2] !== undefined,
      from: file === "react.ts" && m[3] === "react" ? "./react" : m[3]!,
    })),
  )
  expect(imports.length).toBeGreaterThan(0)
  expect(imports.filter(({ typeOnly, from }) => !typeOnly && !from.startsWith("./"))).toEqual([])
})
