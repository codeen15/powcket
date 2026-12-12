import { expect, test } from "vitest"
import { missingRequired, parseSchema, slugify, validateEntry } from "../src/validate.ts"

const schema = parseSchema({
  collections: {
    authors: { id: "c_authors", fields: {} },
    tags: { id: "c_tags", fields: {} },
    posts: {
      id: "c_posts",
      fields: {
        title: { id: "f_title", type: "text", required: true },
        slug: { id: "f_slug", type: "slug" },
        kind: { id: "f_kind", type: "select", options: ["a", "b"] },
        price: { id: "f_price", type: "number" },
        live: { id: "f_live", type: "boolean" },
        date: { id: "f_date", type: "date" },
        text: { id: "f_text", type: "richtext" },
        extra: { id: "f_extra", type: "json" },
        cover: { id: "f_cover", type: "media" },
        author: { id: "f_author", type: "relation", to: "authors" },
        tags: { id: "f_tags", type: "relation", to: "tags", many: true },
        body: { id: "f_body", type: "blocks", allow: ["hero"] },
      },
    },
    strict: {
      id: "c_strict",
      fields: {
        count: { id: "f_count", type: "number", required: true },
        live: { id: "f_live", type: "boolean", required: true },
        tags: { id: "f_tags", type: "relation", to: "tags", many: true, required: true },
        body: { id: "f_body", type: "blocks", allow: ["hero"], required: true },
      },
    },
  },
  blocks: {
    hero: {
      id: "b_hero",
      fields: {
        heading: { id: "f_head", type: "text", required: true },
        by: { id: "f_by", type: "relation", to: "authors" },
      },
    },
    other: { id: "b_other", fields: {} },
  },
})
const posts = schema.entities.get("posts")!
const strict = schema.entities.get("strict")!

test.each<[string, unknown, unknown]>([
  ["title", "Hi", "Hi"],
  ["title", null, null],
  ["slug", "新闻-2026", "新闻-2026"],
  ["kind", "b", "b"],
  ["price", 1.5, 1.5],
  ["live", false, false],
  ["date", "2026-01-02", "2026-01-02T00:00:00.000Z"],
  ["date", "2026-01-02T10:00:00+07:00", "2026-01-02T03:00:00.000Z"],
  ["date", new Date(0), "1970-01-01T00:00:00.000Z"],
  ["text", { type: "doc", content: [] }, { type: "doc", content: [] }],
  ["extra", [1, { a: null }], [1, { a: null }]],
  ["cover", { id: "m1" }, "m1"],
  ["author", { id: "a1" }, "a1"],
  ["author", { id: "a1", name: "Ann" }, "a1"],
  ["tags", ["t1", { id: "t2" }, "t1"], ["t1", "t2"]],
  ["tags", null, []],
  ["body", [{ type: "hero", id: "x", heading: "Hi", by: { id: "a1" } }], [{ i: "x", b: "b_hero", f: { f_head: "Hi", f_by: "a1" } }]],
  ["body", null, []],
])("normalises %s %j", (field, input, expected) => {
  expect(validateEntry(schema, posts, { [field]: input })).toEqual({ data: { [field]: expected }, issues: [] })
})

test.each<[string, unknown, string]>([
  ["title", 5, "title"],
  ["title", "a\u0000b", "title"],
  ["titel", "x", "titel"],
  ["kind", "c", "kind"],
  ["price", Infinity, "price"],
  ["price", "5", "price"],
  ["live", 1, "live"],
  ["date", "tomorrow", "date"],
  ["date", "2026-01-02T10:00", "date"],
  ["date", "2026-02-30", "date"],
  ["date", new Date(NaN), "date"],
  ["date", "0000-01-01T00:00:00+07:00", "date"],
  ["slug", "Not A Slug", "slug"],
  ["slug", "", "slug"],
  ["text", { type: "para" }, "text"],
  ["text", "plain", "text"],
  ["extra", { a: ["\u0000"] }, "extra"],
  ["extra", { "\u0000": 1 }, "extra"],
  ["author", 5, "author"],
  ["author", "", "author"],
  ["tags", "t1", "tags"],
  ["tags", ["t1", 5], "tags.1"],
  ["body", {}, "body"],
  ["body", ["x"], "body.0"],
  ["body", [{ type: "nope" }], "body.0.type"],
  ["body", [{ type: "other" }], "body.0.type"],
  ["body", [{ type: "hero", headng: "x" }], "body.0.headng"],
  ["body", [{ type: "hero", heading: 5 }], "body.0.heading"],
  ["body", [{ type: "hero", id: "x" }, { type: "hero", id: "x" }], "body.1.id"],
])("rejects %s %j", (field, input, path) => {
  expect(validateEntry(schema, posts, { [field]: input }).issues.map((i) => i.path)).toEqual([path])
})

test("only includes fields that were given", () => {
  expect(validateEntry(schema, posts, { title: undefined }).data).toEqual({})
})

test("gives new block items a unique id", () => {
  const { data } = validateEntry(schema, posts, { body: [{ type: "hero" }, { type: "hero" }] })
  const ids = (data.body as { i: string }[]).map((b) => b.i)
  expect(ids.every((id) => id.length > 10)).toBe(true)
  expect(new Set(ids).size).toBe(2)
})

test("rejects an entry that isn't an object", () => {
  for (const input of [null, [], "x"]) expect(validateEntry(schema, posts, input).issues).toHaveLength(1)
})

test.each([[{}], [{ title: null }], [{ title: "  " }]])("title is missing in %j", (data) => {
  expect(missingRequired(schema, posts, data).map((i) => i.path)).toEqual(["title"])
})

test("required fields inside blocks are checked", () => {
  const { data } = validateEntry(schema, posts, { title: "x", body: [{ type: "hero" }] })
  expect(missingRequired(schema, posts, data).map((i) => i.path)).toEqual(["body.0.heading"])
})

test("zero and false count as present, empty lists don't", () => {
  const data = { count: 0, live: false, tags: [], body: [] }
  expect(missingRequired(schema, strict, data).map((i) => i.path)).toEqual(["tags", "body"])
})

test.each([
  ["Héllo, World!", "hello-world"],
  ["  a -- b ", "a-b"],
  ["新闻 2026", "新闻-2026"],
  ["हिन्दी", "हिन्दी"],
  ["한국어", "한국어"],
  ["İstanbul", "istanbul"],
  ["🎉", ""],
  ["Acme™ launch", "acmetm-launch"],
  ["№ 5 guide", "no-5-guide"],
  ["a".repeat(79) + " bcd", "a".repeat(79)],
])("slugify %j", (input, expected) => {
  expect(slugify(input)).toBe(expected)
  expect(slugify(expected)).toBe(expected)
})

test("a long slug never ends in half a character", () => {
  expect(slugify("a" + "𠮷".repeat(60)).isWellFormed()).toBe(true)
})

test("a generated slug is always a valid slug, whatever the character", () => {
  const unstable: string[] = []
  for (let code = 0; code <= 0x3ffff; code++) {
    if (code >= 0xd800 && code <= 0xdfff) continue
    const slug = slugify(`a${String.fromCodePoint(code)}b`)
    if (slugify(slug) !== slug) unstable.push(code.toString(16))
  }
  expect(unstable).toEqual([])
})
