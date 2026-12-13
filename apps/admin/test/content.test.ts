import { afterEach, expect, it, vi } from "vitest"
import {
  countEntries,
  createEntry,
  deleteEntry,
  findEntries,
  getEntry,
  getSingleton,
  publishEntry,
  saveEntry,
  unpublishEntry,
} from "../src/api/content.ts"
import { mockFetch } from "./fetch.ts"

afterEach(() => vi.unstubAllGlobals())

it("reads drafts, posting the query", async () => {
  const mock = mockFetch({
    "POST /api/content/posts/query": { data: [] },
    "POST /api/content/posts/query/count": { data: 7 },
  })
  await findEntries("posts", { limit: 25, status: "changed" })
  expect(await countEntries("posts", { where: { title: { contains: "a" } }, status: "changed" })).toBe(7)
  const bodies = mock.mock.calls.map(([, init]) => JSON.parse((init as RequestInit).body as string))
  expect(bodies).toEqual([
    { stage: "draft", limit: 25, status: "changed" },
    { stage: "draft", where: { title: { contains: "a" } }, status: "changed" },
  ])
})

it("gets one entry by id, or null", async () => {
  const mock = mockFetch({ "POST /api/content/posts/query": ({ body }) => ({ data: body.where.id === "a" ? [{ id: "a" }] : [] }) })
  expect(await getEntry("posts", "a")).toEqual({ id: "a" })
  expect(await getEntry("posts", "b")).toBeNull()
  expect(JSON.parse((mock.mock.calls[0]?.[1] as RequestInit).body as string)).toMatchObject({ stage: "draft", where: { id: "a" } })
})

it("reads a singleton draft from the address", async () => {
  const mock = mockFetch({ "GET /api/singletons/site": { data: null } })
  expect(await getSingleton("site")).toBeNull()
  const url = String(mock.mock.calls[0]?.[0])
  expect(JSON.parse(new URL(url, "http://x").searchParams.get("q")!)).toEqual({ stage: "draft" })
})

it("writes entries and singletons", async () => {
  const mock = mockFetch({
    "POST /api/content/posts": { data: {} },
    "PATCH /api/content/posts/1": { data: {} },
    "PATCH /api/singletons/site": { data: {} },
    "POST /api/content/posts/1/publish": { data: {} },
    "POST /api/singletons/site/publish": { data: {} },
    "POST /api/content/posts/1/unpublish": { data: {} },
    "POST /api/singletons/site/unpublish": { data: {} },
    "DELETE /api/content/posts/1": { data: null },
  })
  const entry = { kind: "collection", name: "posts", id: "1" } as const
  const site = { kind: "singleton", name: "site" } as const
  await createEntry("posts", { title: "Hi" })
  await saveEntry(entry, { title: "Hi" }, 2)
  await saveEntry(site, { name: "x" }, 4)
  await publishEntry(entry, 5)
  await publishEntry(site)
  await unpublishEntry(entry)
  await unpublishEntry(site)
  await deleteEntry("posts", "1")
  const bodies = mock.mock.calls.map(([, init]) => JSON.parse((init as RequestInit).body as string))
  expect(bodies).toEqual([{ title: "Hi" }, { title: "Hi", version: 2 }, { name: "x", version: 4 }, { version: 5 }, {}, {}, {}, {}])
})
