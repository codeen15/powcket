import { expect, test } from "vitest"
import { parseSchema, SchemaError } from "../src/validate.ts"

const base = { collections: { posts: { id: "c_posts", fields: { title: { id: "f_title", type: "text" } } } } }

function issuesOf(schema: unknown) {
  try {
    parseSchema(schema)
    return []
  } catch (error) {
    if (!(error instanceof SchemaError)) throw error
    return error.issues
  }
}

test("parses a valid schema", () => {
  const posts = parseSchema(base).entities.get("posts")!
  expect(posts).toMatchObject({ id: "c_posts", name: "posts", kind: "collection" })
  expect(posts.fields.get("title")).toMatchObject({ id: "f_title", name: "title", type: "text" })
})

test("parses singletons and blocks", () => {
  const parsed = parseSchema({
    ...base,
    singletons: { siteSettings: { id: "s_site", fields: {} } },
    blocks: { hero: { id: "b_hero", icon: "star", fields: { heading: { id: "f_head", type: "text" } } } },
  })
  expect(parsed.entities.get("siteSettings")?.kind).toBe("singleton")
  expect(parsed.blocks.get("hero")).toBe(parsed.blocksById.get("b_hero"))
})

test("accepts labels on types and fields", () => {
  const parsed = parseSchema({
    collections: {
      posts: { id: "c_posts", label: "Blog posts", icon: "article", fields: { at: { id: "f_at", type: "date", label: "Published at" } } },
    },
    singletons: { site: { id: "s_site", label: "Site", icon: "gear", fields: {} } },
    blocks: { hero: { id: "b_hero", label: "Hero banner", icon: "star", fields: {} } },
  })
  expect(parsed.entities.get("posts")).toMatchObject({ label: "Blog posts", icon: "article" })
  expect(parsed.entities.get("posts")!.fields.get("at")).toMatchObject({ label: "Published at" })
  expect(parsed.entities.get("site")).toMatchObject({ label: "Site", icon: "gear" })
  expect(parsed.blocks.get("hero")).toMatchObject({ label: "Hero banner", icon: "star" })
})

test("rejects empty and long labels", () => {
  const withLabel = (label: string) => ({
    collections: { posts: { id: "c_posts", label, fields: { title: { id: "f_title", type: "text", label } } } },
  })
  for (const label of ["", "x".repeat(61)])
    expect(issuesOf(withLabel(label)).map((issue) => issue.path)).toEqual(
      expect.arrayContaining(["collections.posts.label", "collections.posts.fields.title.label"]),
    )
  expect(issuesOf(withLabel("x".repeat(60)))).toEqual([])
})

// The CLI prints labels, as in `powcket pull`, and a terminal runs what a control character starts.
test("rejects control characters in labels, icons and menu groups", () => {
  const clear = "Posts\u001b]52;c;cHduZWQ=\u0007"
  const schema = {
    collections: { posts: { id: "c_posts", label: clear, icon: "a\u009b2J", fields: { title: { id: "f_title", type: "text", label: "a\u0000" } } } },
    menu: [{ label: "Blog\u001b[2J", items: ["posts"] }],
  }
  expect(issuesOf(schema).map((issue) => issue.path).toSorted()).toEqual([
    "collections.posts.fields.title.label",
    "collections.posts.icon",
    "collections.posts.label",
    "menu.0.label",
  ])
  expect(issuesOf({ collections: { posts: { id: "c_posts", label: "Café ☕ — news", fields: {} } } })).toEqual([])
})

const posts = "collections.posts"
const cases: [string, (s: any) => void, string][] = [
  ["missing id", (s) => delete s.collections.posts.id, `${posts}.id`],
  ["wrong id prefix", (s) => (s.collections.posts.id = "b_posts"), `${posts}.id`],
  ["bad name", (s) => (s.collections["My Posts"] = { id: "c_mine", fields: {} }), "collections.My Posts"],
  ["too long name", (s) => (s.collections["a".repeat(31)] = { id: "c_long", fields: {} }), `collections.${"a".repeat(31)}`],
  ["reserved entity", (s) => (s.collections.then = { id: "c_then", fields: {} }), "collections.then"],
  ["reserved field", (s) => (s.collections.posts.fields.stage = { id: "f_st", type: "text" }), `${posts}.fields.stage`],
  ["case-only clash", (s) => (s.collections.posts.fields.tiTle = { id: "f_t2", type: "text" }), `${posts}.fields.tiTle`],
  ["entity name clash", (s) => (s.singletons = { postS: { id: "s_posts", fields: {} } }), "singletons.postS"],
  ["duplicate entity id", (s) => (s.collections.news = { id: "c_posts", fields: {} }), "collections.news.id"],
  ["unknown relation", (s) => (s.collections.posts.fields.a = { id: "f_aa", type: "relation", to: "nope" }), `${posts}.fields.a.to`],
  ["unknown block", (s) => (s.collections.posts.fields.b = { id: "f_bb", type: "blocks", allow: ["nope"] }), `${posts}.fields.b.allow`],
  ["empty allow", (s) => (s.collections.posts.fields.b = { id: "f_bb", type: "blocks", allow: [] }), `${posts}.fields.b.allow`],
  ["duplicate field id", (s) => (s.collections.posts.fields.c = { id: "f_title", type: "text" }), `${posts}.fields.c.id`],
  ["bad slug source", (s) => (s.collections.posts.fields.d = { id: "f_dd", type: "slug", from: "nope" }), `${posts}.fields.d.from`],
  ["duplicate option", (s) => (s.collections.posts.fields.e = { id: "f_ee", type: "select", options: ["a", "a"] }), `${posts}.fields.e.options`],
  ["unknown key", (s) => (s.collections.posts.fields.title.requird = true), `${posts}.fields.title.requird`],
  ["unknown type", (s) => (s.collections.posts.fields.title.type = "txt"), `${posts}.fields.title.type`],
]

test.each(cases)("rejects %s", (_name, mutate, path) => {
  const schema = structuredClone(base)
  mutate(schema)
  expect(issuesOf(schema).map((issue) => issue.path)).toContain(path)
})

test.each(["xmin", "xmax", "cmin", "cmax", "ctid", "tableoid"])("reserves %s, which Postgres uses itself", (name) => {
  const schema: any = structuredClone(base)
  schema.collections.posts.fields[name] = { id: "f_sys", type: "text" }
  expect(issuesOf(schema).map((i) => i.path)).toEqual([`${posts}.fields.${name}`])
})

test.each(["updatedBy", "publishedVersion"])("rejects the reserved field name %s", (name) => {
  const schema: any = structuredClone(base)
  schema.collections.posts.fields[name] = { id: "f_sys", type: "text" }
  expect(issuesOf(schema)).toEqual([
    { path: `${posts}.fields.${name}`, message: expect.stringMatching(/reserved name/) },
  ])
})

test("a singleton can't be the target of a relation", () => {
  const schema: any = structuredClone(base)
  schema.singletons = { site: { id: "s_site", fields: {} } }
  schema.collections.posts.fields.site = { id: "f_site", type: "relation", to: "site" }
  expect(issuesOf(schema).map((i) => i.path)).toEqual([`${posts}.fields.site.to`])
})

test("rejects blocks inside blocks", () => {
  const schema = {
    ...base,
    blocks: { hero: { id: "b_hero", fields: { inner: { id: "f_inner", type: "blocks", allow: ["hero"] } } } },
  }
  expect(issuesOf(schema).map((i) => i.path)).toContain("blocks.hero.fields.inner.type")
})

test("reserves type inside blocks only", () => {
  const schema: any = structuredClone(base)
  schema.collections.posts.fields.type = { id: "f_type", type: "text" }
  schema.blocks = { hero: { id: "b_hero", fields: { type: { id: "f_type", type: "text" } } } }
  expect(issuesOf(schema).map((i) => i.path)).toEqual(["blocks.hero.fields.type"])
})

test("reports every issue at once, and names them in the message", () => {
  const schema: any = structuredClone(base)
  schema.collections.posts.fields.a = { id: "f_aa", type: "relation", to: "nope" }
  schema.collections.posts.fields.b = { id: "f_aa", type: "text" }
  expect(issuesOf(schema)).toHaveLength(2)
  expect(() => parseSchema(schema)).toThrow(/collections\.posts\.fields\.a\.to/)
})

test("rejects things that aren't schemas", () => {
  for (const value of [null, undefined, 5, [], {}]) expect(issuesOf(value).length).toBeGreaterThan(0)
})
