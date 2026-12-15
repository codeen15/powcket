import type { EntityDef, SchemaDef } from "@powcket/schema"
import { expect, it } from "vitest"
import { blocksOf, canInclude, curlCode, fieldRow, queryOf, requestPath, sdkCode, systemRows } from "../src/apiPage/describe.ts"

const schema: SchemaDef = {
  collections: {
    posts: {
      fields: {
        title: { type: "text", required: true },
        cover: { type: "media", required: true },
        author: { type: "relation", to: "authors", required: true },
        tags: { type: "relation", to: "authors", many: true },
        body: { type: "blocks", allow: ["hero", "gone"] },
        more: { type: "blocks", allow: ["hero", "quote"] },
      },
    },
    authors: { fields: { name: { type: "text" } } },
  },
  blocks: { hero: { fields: { heading: { type: "text" } } }, quote: { fields: {} } },
}
const posts = schema.collections.posts!
const live = { drafts: false, included: false }
const type = (field: EntityDef["fields"][string], options = live) => fieldRow("x", field, options, { collections: {} }).type

it("asks for one entry, and adds only what was chosen", () => {
  expect(queryOf(posts, { kind: "collection", ...live })).toEqual({ limit: 1 })
  expect(queryOf(posts, { kind: "collection", drafts: true, included: true, entry: "e1" })).toEqual({
    where: { id: "e1" },
    include: { cover: true, author: true, tags: true, body: true, more: true },
    stage: "draft",
    limit: 1,
  })
  expect(queryOf(posts, { kind: "singleton", ...live })).toEqual({})
})

it("only offers to include what holds files or other entries", () => {
  expect(canInclude(posts)).toBe(true)
  expect(canInclude(schema.collections.authors!)).toBe(false)
})

it("writes the same request as an address, curl and SDK code", () => {
  const query = { where: { id: "e1" }, include: { cover: true as const }, limit: 1 as const }
  const target = { kind: "collection" as const, name: "posts" }
  expect(requestPath(target, {})).toBe("/api/content/posts")
  expect(new URLSearchParams(requestPath(target, query).split("?")[1]).get("q")).toBe(JSON.stringify(query))
  expect(curlCode("https://cms.example.com", target, query)).toBe(
    `curl -G "https://cms.example.com/api/content/posts" \\\n  -H "Authorization: Bearer $POWCKET_TOKEN" \\\n  --data-urlencode 'q={"where":{"id":"e1"},"include":{"cover":true},"limit":1}'`,
  )
  expect(sdkCode(target, query)).toBe(`const entries = await cms.posts.find({\n  where: { id: "e1" },\n  include: { cover: true },\n  limit: 1,\n})`)
})

it("keeps an entry id from the address inside curl's quotes, whatever it holds", () => {
  // The id comes from ?entry= in the admin's address, so a link can put a single quote in it.
  const query = { where: { id: "x'; touch pwned; '" }, limit: 1 as const }
  const code = curlCode("http://x", { kind: "collection", name: "posts" }, query)
  expect(code.split("\n").at(-1)).toBe(`  --data-urlencode 'q={"where":{"id":"x'\\''; touch pwned; '\\''"},"limit":1}'`)
})

it("writes a singleton's request without a query when there is nothing to ask", () => {
  const target = { kind: "singleton" as const, name: "settings" }
  expect(requestPath(target, {})).toBe("/api/singletons/settings")
  expect(curlCode("http://x", target, {})).toBe(`curl "http://x/api/singletons/settings" \\\n  -H "Authorization: Bearer $POWCKET_TOKEN"`)
  expect(sdkCode(target, {})).toBe("const entry = await cms.settings.get()")
})

it("promises a required value in published content, but not in drafts", () => {
  expect(type({ type: "text", required: true })).toBe("string")
  expect(type({ type: "text" })).toBe("string | null")
  expect(type({ type: "text", required: true }, { drafts: true, included: false })).toBe("string | null")
  expect(type({ type: "select", options: ["A", "B"], required: true })).toBe('"A" | "B"')
})

it("says what including changes, and that what was pointed to can be gone", () => {
  const included = { drafts: false, included: true }
  expect(type(posts.fields.cover!)).toBe("{ id }")
  expect(type(posts.fields.cover!, included)).toBe("{ id, url, name, type, size, width, height, alt } | null")
  expect(type(posts.fields.author!)).toBe("{ id }")
  expect(type(posts.fields.author!, included)).toBe("authors entry | null")
  // Lists are never null
  expect(type(posts.fields.tags!)).toBe("{ id }[]")
  expect(type(posts.fields.tags!, included)).toBe("authors entry[]")
  expect(type(posts.fields.body!)).toBe("block[]")
})

it("lists what every entry has, and what only a draft has", () => {
  expect(systemRows(false).map(({ name }) => name)).toEqual(["id", "version", "createdAt", "updatedAt", "publishedAt"])
  expect(systemRows(true).map(({ name }) => name)).toEqual(["id", "version", "createdAt", "updatedAt", "publishedAt", "publishedVersion", "updatedBy"])
})

it("finds each block type once, with the fields that can hold it", () => {
  expect(blocksOf(schema, posts).map(({ name, usedIn }) => [name, usedIn])).toEqual([
    ["hero", ["body", "more"]],
    ["quote", ["more"]],
  ])
})
