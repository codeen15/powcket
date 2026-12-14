import { expect, test } from "vitest"
import type { SchemaDef } from "../src/index.ts"
import { mergeSchemas, parseSchema, sameSchema, SchemaError } from "../src/validate.ts"

const base: any = {
  collections: {
    authors: { id: "c_authors", fields: { name: { id: "f_name", type: "text" } } },
    posts: {
      id: "c_posts",
      fields: {
        title: { id: "f_title", type: "text" },
        author: { id: "f_author", type: "relation", to: "authors" },
        body: { id: "f_body", type: "blocks", allow: ["hero"] },
      },
    },
  },
  blocks: { hero: { id: "b_hero", fields: { heading: { id: "f_head", type: "text" } } } },
}

type Edit = (schema: any) => void
function merge(live: Edit, local: Edit, prefer?: "live" | "local") {
  const edited = (edit: Edit): SchemaDef => {
    const schema = structuredClone(base)
    edit(schema)
    parseSchema(schema)
    return schema
  }
  const result = mergeSchemas({ base, live: edited(live), local: edited(local), prefer })
  return { ...result, schema: result.schema as any }
}
const none: Edit = () => {}
function rename(object: any, from: string, to: string) {
  object[to] = object[from]
  delete object[from]
}

test("takes live additions, renames, changes and deletions", () => {
  const live: Edit = (s) => {
    s.collections.posts.fields.day = { id: "f_day", type: "date" }
    s.collections.tags = { id: "c_tags", fields: {} }
    rename(s.collections.posts.fields, "title", "headline")
    s.collections.authors.icon = "user"
    delete s.collections.posts.fields.body
    delete s.blocks.hero
    s.singletons = { site: { id: "s_site", fields: {} } }
  }
  const { schema, conflicts } = merge(live, none)
  const expected = structuredClone(base)
  live(expected)
  expect(conflicts).toEqual([])
  expect(sameSchema(schema, expected)).toBe(true)
})

test("keeps local changes, and combines them with live ones", () => {
  const { schema, conflicts } = merge(
    (s) => (s.collections.posts.fields.title.required = true),
    (s) => {
      s.pulledRevision = "r_abcd"
      s.collections.posts.fields.local = { id: "f_local", type: "number" }
      delete s.collections.authors.fields.name
    },
  )
  expect(conflicts).toEqual([])
  expect(schema.pulledRevision).toBe("r_abcd")
  expect(schema.collections.posts.fields).toMatchObject({ title: { required: true }, local: { id: "f_local" } })
  expect(schema.collections.authors.fields).toEqual({})
})

test("keeps local order and puts live additions last", () => {
  const { schema } = merge(
    (s) => (s.collections.posts.fields = { live: { id: "f_live", type: "text" }, ...s.collections.posts.fields }),
    (s) => (s.collections.posts.fields = Object.fromEntries(Object.entries(s.collections.posts.fields).reverse())),
  )
  expect(Object.keys(schema.collections.posts.fields)).toEqual(["body", "author", "title", "live"])
})

test("the same change on both sides is not a conflict", () => {
  const same: Edit = (s) => {
    s.collections.posts.fields.title.required = true
    delete s.collections.posts.fields.body
  }
  const { schema, conflicts } = merge(same, same)
  expect(conflicts).toEqual([])
  expect(schema.collections.posts.fields.title.required).toBe(true)
  expect(schema.collections.posts.fields.body).toBeUndefined()
})

test("different changes to one field are a conflict, which prefer settles", () => {
  const live: Edit = (s) => rename(s.collections.posts.fields, "title", "headline")
  const local: Edit = (s) => (s.collections.posts.fields.title.required = true)
  expect(merge(live, local).conflicts).toEqual([
    {
      path: "collections.posts.fields.title",
      live: { name: "headline", id: "f_title", type: "text" },
      local: { name: "title", id: "f_title", type: "text", required: true },
    },
  ])
  const preferLive = merge(live, local, "live")
  expect(preferLive.conflicts).toEqual([])
  expect(preferLive.schema.collections.posts.fields.headline).toEqual({ id: "f_title", type: "text" })
  expect(preferLive.schema.collections.posts.fields.title).toBeUndefined()
  const preferLocal = merge(live, local, "local")
  expect(preferLocal.schema.collections.posts.fields.title.required).toBe(true)
  expect(preferLocal.schema.collections.posts.fields.headline).toBeUndefined()
})

test("deleting a field the other side changed is a conflict", () => {
  const remove: Edit = (s) => delete s.collections.posts.fields.title
  const change: Edit = (s) => (s.collections.posts.fields.title.required = true)
  expect(merge(remove, change).conflicts).toMatchObject([{ live: undefined, local: { required: true } }])
  expect(merge(remove, change, "live").schema.collections.posts.fields.title).toBeUndefined()
  expect(merge(remove, change, "local").schema.collections.posts.fields.title.required).toBe(true)
})

test("settings of a collection conflict separately from its fields", () => {
  const { conflicts } = merge(
    (s) => (s.collections.posts.icon = "a"),
    (s) => {
      s.collections.posts.icon = "b"
      s.collections.posts.fields.title.required = true
    },
  )
  expect(conflicts).toEqual([
    { path: "collections.posts", live: { name: "posts", id: "c_posts", icon: "a" }, local: { name: "posts", id: "c_posts", icon: "b" } },
  ])
})

test("a live rename updates local references to it", () => {
  const { schema, conflicts } = merge(
    (s) => {
      rename(s.collections, "authors", "people")
      s.collections.posts.fields.author.to = "people"
      rename(s.blocks, "hero", "banner")
      s.collections.posts.fields.body.allow = ["banner"]
      rename(s.collections.posts.fields, "title", "headline")
    },
    (s) => {
      s.collections.posts.fields.editor = { id: "f_editor", type: "relation", to: "authors" }
      s.collections.authors.fields.page = { id: "f_page", type: "blocks", allow: ["hero"] }
      s.collections.posts.fields.slug = { id: "f_slug", type: "slug", from: "title" }
      s.collections.posts.previewUrl = "/posts/{title}/{id}"
    },
  )
  expect(conflicts).toEqual([])
  expect(schema.collections.posts.previewUrl).toBe("/posts/{headline}/{id}")
  expect(schema.collections.posts.fields.editor.to).toBe("people")
  expect(schema.collections.people.fields.page.allow).toEqual(["banner"])
  expect(schema.collections.posts.fields.slug.from).toBe("headline")
  parseSchema(schema)
})

test("deleting a collection the other side worked on is one conflict", () => {
  const remove: Edit = (s) => {
    delete s.collections.authors
    delete s.collections.posts.fields.author
  }
  const extend: Edit = (s) => (s.collections.authors.fields.age = { id: "f_age", type: "number" })
  expect(merge(remove, extend).conflicts).toMatchObject([
    { path: "collections.authors", live: undefined, local: { name: "authors" } },
  ])
  expect(merge(extend, remove).conflicts).toMatchObject([
    { path: "collections.authors", live: { name: "authors" }, local: undefined },
  ])
  expect(merge(remove, extend, "live").schema.collections.authors).toBeUndefined()
  expect(merge(extend, remove, "live").schema.collections.authors.fields.age).toBeDefined()
  expect(merge(remove, none).schema.collections.authors).toBeUndefined()
})

test("two things that end up with one name are an error, not a silent loss", () => {
  const add =
    (id: string): Edit =>
    (s) =>
      (s.collections.posts.fields.day = { id, type: "date" })
  expect(() => merge(add("f_one"), add("f_two"))).toThrow(SchemaError)
  expect(() => merge(add("f_one"), add("f_two"))).toThrow(/collections\.posts\.fields\.day/)
  const tags =
    (id: string): Edit =>
    (s) =>
      (s.collections.tags = { id, fields: {} })
  expect(() => merge(tags("c_one"), tags("c_two"))).toThrow(/collections\.tags/)
})

test("sameSchema ignores key order, the marker and unset options, but not settings", () => {
  const reordered = { blocks: base.blocks, pulledRevision: "r_abcd", singletons: {}, collections: base.collections }
  expect(sameSchema(base, reordered)).toBe(true)
  const changed = (edit: Edit) => {
    const schema = structuredClone(base)
    edit(schema)
    return sameSchema(base, schema)
  }
  expect(changed((s) => (s.collections.posts.fields.title.required = false))).toBe(true)
  expect(changed((s) => (s.collections.posts.icon = "star"))).toBe(false)
  expect(changed((s) => rename(s.collections.posts.fields, "title", "name"))).toBe(false)
})

const fieldNames = (schema: any) => Object.keys(schema.collections.posts.fields)
const reorder =
  (...names: string[]): Edit =>
  (s) => {
    const fields = s.collections.posts.fields
    s.collections.posts.fields = Object.fromEntries([...names, ...Object.keys(fields)].map((name) => [name, fields[name]]))
  }

test("sameSchema notices field order", () => {
  const { posts, authors } = base.collections
  const title = posts.fields.title
  const keysMoved = { ...base, collections: { posts: { fields: posts.fields, id: posts.id }, authors } }
  expect(sameSchema(base, keysMoved)).toBe(true)
  const settingsMoved = structuredClone(base)
  settingsMoved.collections.posts.fields.title = { type: title.type, id: title.id }
  expect(sameSchema(base, settingsMoved)).toBe(true)
  const fieldsMoved = structuredClone(base)
  reorder("body")(fieldsMoved)
  expect(sameSchema(base, fieldsMoved)).toBe(false)
})

test("a live reorder survives a pull when the file did not reorder", () => {
  const { schema, conflicts } = merge(reorder("body", "author"), (s) => {
    s.collections.posts.fields.local = { id: "f_local", type: "number" }
    s.collections.posts.fields.title.required = true
  })
  expect(conflicts).toEqual([])
  expect(fieldNames(schema)).toEqual(["body", "author", "title", "local"])
  expect(schema.collections.posts.fields.title.required).toBe(true)
})

test("a field the file added comes after live's order, even when it removed others", () => {
  const { schema } = merge(reorder("body"), (s) => {
    s.collections.posts.fields = { local: { id: "f_local", type: "number" }, ...s.collections.posts.fields }
    delete s.collections.posts.fields.author
  })
  expect(fieldNames(schema)).toEqual(["body", "title", "local"])
})

test("both sides reordering the same fields differently is a conflict", () => {
  const live = reorder("body", "title")
  const local = (s: any) => {
    reorder("author")(s)
    s.collections.posts.fields.local = { id: "f_local", type: "number" }
  }
  expect(merge(live, local).conflicts).toEqual([
    { path: "collections.posts.fields", live: ["body", "title", "author"], local: ["author", "title", "body", "local"] },
  ])
  expect(fieldNames(merge(live, local, "live").schema)).toEqual(["body", "title", "author", "local"])
  expect(fieldNames(merge(live, local, "local").schema)).toEqual(["author", "title", "body", "local"])
  const same = merge(reorder("body"), (s) => {
    reorder("body")(s)
    s.collections.posts.fields.local = { id: "f_local", type: "number" }
  })
  expect(same.conflicts).toEqual([])
  expect(fieldNames(same.schema)).toEqual(["body", "title", "author", "local"])
})

test("deleting a collection the other side reordered is a conflict", () => {
  const remove: Edit = (s) => delete s.collections.posts
  expect(merge(remove, reorder("body")).conflicts).toMatchObject([{ path: "collections.posts", live: undefined }])
})

test("labels merge like other settings", () => {
  const { schema, conflicts } = merge(
    (s) => {
      s.collections.posts.label = "News"
      s.collections.posts.fields.title.label = "Headline"
    },
    (s) => {
      s.collections.authors.icon = "user"
      s.collections.posts.fields.author.required = true
    },
  )
  expect(conflicts).toEqual([])
  expect(schema.collections.posts.label).toBe("News")
  expect(schema.collections.authors.icon).toBe("user")
  expect(schema.collections.posts.fields.title.label).toBe("Headline")
  expect(schema.collections.posts.fields.author.required).toBe(true)
})
