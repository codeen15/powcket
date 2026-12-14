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
  }, ['Rename field "kind" to "title" in "posts"', 'Rename field "title" to "kind" in "posts"', 'Reorder the fields of "posts"']],
  ["a new id with an old name", (s) => (s.collections.authors.fields.name.id = "f_new"), ['Add field "name" to "authors"', 'Delete field "name" from "authors"']],
  ["a renamed target", (s) => {
    rename(s.collections, "authors", "people")
    s.collections.posts.fields.author.to = "people"
  }, ['Rename collection "authors" to "people"']],
  ["unset options", (s) => (s.collections.authors.fields.name.required = false), []],
  ["a new preview page", (s) => (s.collections.posts.previewUrl = "/posts/{slug}"), ['Change the preview page of "posts"']],
  ["reordered fields", (s) => reverse(s.collections.posts.fields), ['Reorder the fields of "posts"']],
  ["reordered options", (s) => (s.collections.posts.fields.kind.options = ["b", "a"]), ['Reorder the options of "kind" in "posts"']],
  ["a new label", (s) => (s.collections.posts.fields.kind.label = "Topic"), ['Change the label of "kind" in "posts" to "Topic"']],
  ["a block's new label", (s) => (s.blocks.hero.label = "Hero"), ['Change the label of "hero" to "Hero"']],
  ["a changed icon", (s) => (s.collections.posts.icon = "star"), ['Change the icon of "posts"']],
])("finds %s", (_name, edit, expected) => {
  expect(changes(edit)).toEqual(expected)
})

function reverse(fields: any) {
  const entries = Object.entries(fields).reverse()
  for (const key of Object.keys(fields)) delete fields[key]
  Object.assign(fields, Object.fromEntries(entries))
}

const parsed = (edit: (schema: any) => void = () => {}) => {
  const schema: any = base()
  edit(schema)
  return parseSchema(schema)
}
const owner = (name: string, kind = "collection") => {
  const { id } = kind === "block" ? parsed().blocks.get(name)! : parsed().entities.get(name)!
  return { kind, id, name }
}
const fieldOf = (schema: ReturnType<typeof parsed>, owner: string, name: string) => schema.entities.get(owner)!.fields.get(name)!

test("reports reordered fields once per type", () => {
  const swapped = parsed((s) => {
    const { title, kind, ...rest } = s.collections.posts.fields
    s.collections.posts.fields = { kind, title, ...rest }
  })
  expect(diffSchemas(parsed(), swapped)).toEqual([{ kind: "reorder", owner: owner("posts") }])
  const added = parsed((s) => (s.collections.posts.fields.day = { id: "f_day", type: "date" }))
  expect(diffSchemas(parsed(), added).map((change) => change.kind)).toEqual(["addField"])
  const addedFirst = parsed((s) => (s.collections.posts.fields = { day: { id: "f_day", type: "date" }, ...s.collections.posts.fields }))
  expect(diffSchemas(parsed(), addedFirst).map((change) => change.kind)).toEqual(["addField"])
})

test("reports reordered select options, not a field change", () => {
  const next = parsed((s) => (s.collections.posts.fields.kind.options = ["b", "a"]))
  expect(diffSchemas(parsed(), next)).toEqual([
    { kind: "reorder", owner: owner("posts"), field: fieldOf(next, "posts", "kind") },
  ])
})

test("reports label and icon changes", () => {
  const labelled = parsed((s) => {
    s.collections.posts.label = "News"
    s.collections.posts.icon = "star"
    s.blocks.hero.icon = "image"
    s.collections.posts.fields.kind.label = "Topic"
  })
  expect(diffSchemas(parsed(), labelled)).toEqual([
    { kind: "relabel", owner: owner("posts"), from: undefined, to: "News" },
    { kind: "changeIcon", owner: owner("posts"), from: "newspaper", to: "star" },
    { kind: "relabel", owner: owner("posts"), field: fieldOf(labelled, "posts", "kind"), from: undefined, to: "Topic" },
    { kind: "changeIcon", owner: owner("hero", "block"), from: undefined, to: "image" },
  ])
  expect(diffSchemas(labelled, parsed()).map(describeChange)).toEqual([
    'Remove the label of "posts"',
    'Change the icon of "posts"',
    'Remove the label of "kind" in "posts"',
    'Change the icon of "hero"',
  ])
})

test("a preview page that follows a renamed field isn't a change of its own", () => {
  const before = parsed((s) => (s.collections.posts.previewUrl = "/posts/{slug}"))
  const after = parsed((s) => {
    s.collections.posts.previewUrl = "/posts/{address}"
    rename(s.collections.posts.fields, "slug", "address")
  })
  expect(diffSchemas(before, after).map((change) => change.kind)).toEqual(["renameField"])
  expect(diffSchemas(before, parsed())).toEqual([{ kind: "changePreview", owner: owner("posts"), from: "/posts/{slug}", to: undefined }])
})

test("a select option change with a new order is only a changeField", () => {
  const next = parsed((s) => (s.collections.posts.fields.kind.options = ["c", "b", "a"]))
  expect(diffSchemas(parsed(), next).map(describeChange)).toEqual(['Change field "kind" in "posts": options'])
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
