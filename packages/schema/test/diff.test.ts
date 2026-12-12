import { expect, test } from "vitest"
import { convertValue, describeChange, diffSchemas, parseSchema, type ParsedField } from "../src/validate.ts"

const base = () => ({
  collections: {
    authors: { id: "c_authors", fields: { name: { id: "f_name", type: "text" } } },
    posts: {
      id: "c_posts",
      icon: "newspaper",
      fields: {
        title: { id: "f_title", type: "text" },
        kind: { id: "f_kind", type: "select", options: ["a", "b"] },
        slug: { id: "f_slug", type: "slug", from: "title" },
        author: { id: "f_author", type: "relation", to: "authors" },
        body: { id: "f_body", type: "blocks", allow: ["hero"] },
      },
    },
  },
  singletons: { site: { id: "s_site", fields: { name: { id: "f_name", type: "text" } } } },
  blocks: { hero: { id: "b_hero", fields: { heading: { id: "f_head", type: "text" } } } },
})

function changes(edit: (schema: any) => void) {
  const next: any = base()
  edit(next)
  return diffSchemas(parseSchema(base()), parseSchema(next)).map(describeChange)
}

/** Renames a key without moving it. */
function rename(object: any, from: string, to: string) {
  const entries = Object.entries(object)
  for (const key of Object.keys(object)) delete object[key]
  for (const [key, value] of entries) object[key === from ? to : key] = value
}

test.each<[string, (s: any) => void, string[]]>([
  ["nothing", () => {}, []],
  ["an added collection", (s) => (s.collections.tags = { id: "c_tags", fields: { a: { id: "f_aa", type: "text" } } }), ['Add collection "tags"']],
  ["a deleted singleton", (s) => delete s.singletons.site, ['Delete singleton "site"']],
  ["a renamed collection", (s) => rename(s.collections, "posts", "news"), ['Rename collection "posts" to "news"']],
  ["an added field", (s) => (s.collections.posts.fields.day = { id: "f_day", type: "date" }), ['Add field "day" to "posts"']],
  ["a deleted field", (s) => delete s.singletons.site.fields.name, ['Delete field "name" from "site"']],
  ["a renamed field", (s) => rename(s.collections.posts.fields, "body", "content"), ['Rename field "body" to "content" in "posts"']],
  ["a changed type", (s) => (s.collections.authors.fields.name.type = "number"), ['Change field "name" in "authors": type']],
  ["changed settings", (s) => Object.assign(s.collections.authors.fields.name, { required: true, unique: true }), ['Change field "name" in "authors": required, unique']],
  ["changed options", (s) => (s.collections.posts.fields.kind.options = ["a"]), ['Change field "kind" in "posts": options']],
  ["a relation to many", (s) => (s.collections.posts.fields.author.many = true), ['Change field "author" in "posts": many']],
  ["a relation to another collection", (s) => (s.collections.posts.fields.author.to = "posts"), ['Change field "author" in "posts": to']],
  ["a block's changes", (s) => {
    s.blocks.hero.fields.heading.required = true
    s.blocks.hero.fields.image = { id: "f_image", type: "media" }
    rename(s.blocks, "hero", "banner")
    s.collections.posts.fields.body.allow = ["banner"]
  }, ['Rename block "hero" to "banner"', 'Change field "heading" in "banner": required', 'Add field "image" to "banner"']],
  ["a renamed and changed field", (s) => {
    s.collections.authors.fields.name.type = "number"
    rename(s.collections.authors.fields, "name", "age")
  }, ['Rename field "name" to "age" in "authors"', 'Change field "age" in "authors": type']],
  ["swapped names", (s) => {
    const { title, kind, ...rest } = s.collections.posts.fields
    s.collections.posts.fields = { title: kind, kind: title, ...rest, slug: { ...rest.slug, from: "kind" } }
  }, ['Rename field "kind" to "title" in "posts"', 'Rename field "title" to "kind" in "posts"']],
  ["a new id with an old name", (s) => (s.collections.authors.fields.name.id = "f_new"), ['Add field "name" to "authors"', 'Delete field "name" from "authors"']],
  ["a renamed target", (s) => {
    rename(s.collections, "authors", "people")
    s.collections.posts.fields.author.to = "people"
  }, ['Rename collection "authors" to "people"']],
  ["icons, preview addresses and order", (s) => {
    Object.assign(s.collections.posts, { icon: "star", previewUrl: "http://x" })
    s.collections.posts.fields = Object.fromEntries(Object.entries(s.collections.posts.fields).reverse())
    s.collections.posts.fields.kind.options = ["b", "a"]
    s.collections.authors.fields.name.required = false
  }, []],
])("finds %s", (_name, edit, expected) => {
  expect(changes(edit)).toEqual(expected)
})

const field = (type: string, extra: object = {}) => ({ id: "f_x", name: "x", type, ...extra }) as ParsedField
const select = (...options: string[]) => field("select", { options })
const relation = (targetId: string, many = false) => field("relation", { to: targetId, targetId, many })

test.each<[string, ParsedField, ParsedField, unknown, unknown, boolean]>([
  ["the same type", field("number"), field("number", { required: true }), 5, 5, false],
  ["empty text that stays text", field("text"), field("text", { required: true }), "", "", false],
  ["an empty list that stays json", field("json"), field("json", { required: true }), [], [], false],
  ["empty text that becomes unique", field("text"), field("text", { unique: true }), "", null, false],
  ["slug to text", field("slug"), field("text"), "a-b", "a-b", false],
  ["select to text", select("A b"), field("text"), "A b", "A b", false],
  ["date to text", field("date"), field("text"), "2026-01-01T00:00:00.000Z", "2026-01-01T00:00:00.000Z", false],
  ["richtext to json", field("richtext"), field("json"), { type: "doc" }, { type: "doc" }, false],
  ["json to richtext", field("json"), field("richtext"), { type: "doc" }, null, true],
  ["valid text to slug", field("text"), field("slug"), "a-b", "a-b", false],
  ["other text to slug", field("text"), field("slug"), "A b", null, true],
  ["empty text to slug", field("text"), field("slug"), "", null, false],
  ["a known option", field("text"), select("a"), "a", "a", false],
  ["an unknown option", field("slug"), select("a"), "b", null, true],
  ["a kept option", select("a", "b"), select("a"), "a", "a", false],
  ["a removed option", select("a", "b"), select("a"), "b", null, true],
  ["text to number", field("text"), field("number"), "5", null, true],
  ["an empty value", field("text"), field("number"), null, null, false],
  ["one to many", relation("c_a"), relation("c_a", true), "1", ["1"], false],
  ["none to many", relation("c_a"), relation("c_a", true), null, [], false],
  ["several to one", relation("c_a", true), relation("c_a"), ["1", "2"], "1", true],
  ["a single link to one", relation("c_a", true), relation("c_a"), ["1"], "1", false],
  ["no links to one", relation("c_a", true), relation("c_a"), [], null, false],
  ["another target", relation("c_a"), relation("c_b"), "1", null, true],
  ["another target, many", relation("c_a", true), relation("c_b", true), ["1"], [], true],
  ["relation to text", relation("c_a"), field("text"), "1", null, true],
  ["no blocks to text", field("blocks", { allow: [] }), field("text"), [], null, false],
])("converts %s", (_name, from, to, value, expected, lost) => {
  expect(convertValue(from, to, value)).toEqual({ value: expected, lost })
})
