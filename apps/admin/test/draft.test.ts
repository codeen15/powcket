import type { Field, SchemaDef } from "@powcket/schema"
import { describe, expect, it } from "vitest"
import {
  addField,
  addType,
  changeFieldType,
  countChanges,
  deleteField,
  deleteType,
  issuesOf,
  moveField,
  renameField,
  renameType,
  setTypeSettings,
  updateField,
  type TypeRef,
} from "../src/builder/draft.ts"

const news: TypeRef = { group: "collections", name: "news" }
const hero: TypeRef = { group: "blocks", name: "hero" }

function sample(): SchemaDef {
  return {
    collections: {
      news: {
        id: "c_news",
        label: "News",
        fields: {
          title: { id: "f_title", type: "text", label: "Title" },
          slug: { id: "f_slug", type: "slug", from: "title" },
          author: { id: "f_author", type: "relation", to: "authors", label: "Author" },
          body: { id: "f_body", type: "blocks", allow: ["hero", "quote"] },
          status: { id: "f_status", type: "select", options: ["Draft", "Live"] },
        },
      },
      authors: { id: "c_authors", fields: { name: { id: "f_name", type: "text" } } },
    },
    singletons: {
      site: { id: "s_site", fields: { featured: { id: "f_featured", type: "relation", to: "news" } } },
    },
    blocks: {
      hero: { id: "b_hero", fields: { heading: { id: "f_heading", type: "text" } } },
      quote: { id: "b_quote", fields: { text: { id: "f_text", type: "text" } } },
    },
  }
}

const fieldNames = (schema: SchemaDef, ref: TypeRef) => Object.keys(schema[ref.group]![ref.name]!.fields)
const typeNames = (schema: SchemaDef, group: "collections" | "singletons" | "blocks") => Object.keys(schema[group] ?? {})
const field = (schema: SchemaDef, ref: TypeRef, name: string) => (schema[ref.group]![ref.name]!.fields as Record<string, Field>)[name]!

describe("operations are pure", () => {
  it("never change the schema they are given", () => {
    const before = sample()
    const frozen = structuredClone(before)
    renameType(before, news, "stories")
    renameField(before, news, "title", "headline")
    deleteField(before, news, "title")
    deleteType(before, hero)
    moveField(before, news, "status", 0)
    addField(before, news, "text", "Subtitle")
    addType(before, "collections", "Events")
    expect(before).toEqual(frozen)
  })
})

describe("renaming a type", () => {
  it("renaming a collection updates relations to it", () => {
    const schema = renameType(sample(), { group: "collections", name: "authors" }, "writers")
    expect(field(schema, news, "author")).toMatchObject({ type: "relation", to: "writers" })
    expect(issuesOf(schema)).toEqual([])
    const again = renameType(sample(), news, "stories")
    expect(field(again, { group: "singletons", name: "site" }, "featured")).toMatchObject({ to: "stories" })
    expect(issuesOf(again)).toEqual([])
  })

  it("renaming a block updates allow lists", () => {
    const schema = renameType(sample(), hero, "banner")
    expect(field(schema, news, "body")).toMatchObject({ allow: ["banner", "quote"] })
    expect(issuesOf(schema)).toEqual([])
  })

  it("keeps the type's position and id", () => {
    const schema = renameType(sample(), { group: "collections", name: "news" }, "stories")
    expect(typeNames(schema, "collections")).toEqual(["stories", "authors"])
    expect(schema.collections.stories!.id).toBe("c_news")
    const blocks = renameType(sample(), hero, "banner")
    expect(typeNames(blocks, "blocks")).toEqual(["banner", "quote"])
    const first = renameType(sample(), { group: "collections", name: "authors" }, "writers")
    expect(typeNames(first, "collections")).toEqual(["news", "writers"])
  })

  it("leaves things alone when the name is unchanged or taken", () => {
    const before = sample()
    expect(renameType(before, news, "news")).toEqual(before)
    expect(renameType(before, news, "authors")).toEqual(before)
  })
})

describe("renaming a field", () => {
  it("renaming a field keeps its place and updates slug sources", () => {
    const schema = renameField(sample(), news, "title", "headline")
    expect(fieldNames(schema, news)).toEqual(["headline", "slug", "author", "body", "status"])
    expect(field(schema, news, "slug")).toMatchObject({ from: "headline" })
    expect(field(schema, news, "headline").id).toBe("f_title")
    expect(issuesOf(schema)).toEqual([])

    const middle = renameField(sample(), news, "author", "writer")
    expect(fieldNames(middle, news)).toEqual(["title", "slug", "writer", "body", "status"])
    const last = renameField(sample(), news, "status", "state")
    expect(fieldNames(last, news)).toEqual(["title", "slug", "author", "body", "state"])
  })

  it("does not touch slugs of other types", () => {
    const schema = sample()
    schema.collections.authors!.fields = {
      ...schema.collections.authors!.fields,
      title: { id: "f_atitle", type: "text" },
      slug: { id: "f_aslug", type: "slug", from: "title" },
    }
    const renamed = renameField(schema, news, "title", "headline")
    expect(field(renamed, { group: "collections", name: "authors" }, "slug")).toMatchObject({ from: "title" })
  })

  it("leaves things alone when the name is unchanged or taken", () => {
    const before = sample()
    expect(renameField(before, news, "title", "title")).toEqual(before)
    expect(renameField(before, news, "title", "status")).toEqual(before)
  })
})

describe("deleting", () => {
  it("deleting a slug's source clears from", () => {
    const schema = deleteField(sample(), news, "title")
    expect(fieldNames(schema, news)).toEqual(["slug", "author", "body", "status"])
    expect(field(schema, news, "slug")).toEqual({ id: "f_slug", type: "slug" })
    expect(issuesOf(schema)).toEqual([])
  })

  it("deleting a block removes it from allow lists", () => {
    const result = deleteType(sample(), hero)
    if (!("schema" in result)) throw new Error("refused")
    expect(typeNames(result.schema, "blocks")).toEqual(["quote"])
    expect(field(result.schema, news, "body")).toMatchObject({ allow: ["quote"] })
    expect(issuesOf(result.schema)).toEqual([])

    const both = deleteType(result.schema, { group: "blocks", name: "quote" })
    if (!("schema" in both)) throw new Error("refused")
    expect(field(both.schema, news, "body")).toMatchObject({ allow: [] })
    expect(issuesOf(both.schema).map((issue) => issue.path)).toEqual(["collections.news.fields.body.allow"])
  })

  it("deleting a referenced collection is refused with names", () => {
    const schema = sample()
    // Singleton and block fields count too, and so does a field without a label
    expect(deleteType(schema, { group: "collections", name: "authors" })).toEqual({ refusedBy: ["Author on News"] })
    expect(deleteType(schema, news)).toEqual({ refusedBy: ["Featured on Site"] })
  })

  it("deletes a collection nothing refers to, and one that refers to itself", () => {
    const schema = sample()
    schema.collections.authors!.fields = { ...schema.collections.authors!.fields, mentor: { id: "f_mentor", type: "relation", to: "authors" } }
    delete (schema.collections.news!.fields as Record<string, Field>).author
    const result = deleteType(schema, { group: "collections", name: "authors" })
    if (!("schema" in result)) throw new Error("refused")
    expect(typeNames(result.schema, "collections")).toEqual(["news"])
    expect(issuesOf(result.schema)).toEqual([])
  })

  it("deletes a singleton", () => {
    const result = deleteType(sample(), { group: "singletons", name: "site" })
    if (!("schema" in result)) throw new Error("refused")
    expect(typeNames(result.schema, "singletons")).toEqual([])
  })
})

describe("issues", () => {
  it("a reserved name shows an issue", () => {
    const withId = addField(sample(), news, "text", "ID")
    expect(withId.name).toBe("id")
    expect(issuesOf(withId.schema)).toEqual([{ path: "collections.news.fields.id", message: "is a reserved name" }])

    const withType = addField(sample(), hero, "text", "Type")
    expect(withType.name).toBe("type")
    expect(issuesOf(withType.schema)).toEqual([{ path: "blocks.hero.fields.type", message: "is a reserved name" }])
    // The same name is fine in a collection
    expect(issuesOf(addField(sample(), news, "text", "Type").schema)).toEqual([])
  })

  it("a label with no valid name leaves an issue", () => {
    const { schema, name } = addField(sample(), news, "text", "日本語")
    expect(name).toBe("")
    expect(issuesOf(schema).map((issue) => issue.path)).toEqual(["collections.news.fields."])
    // A second one doesn't overwrite the first
    const second = addField(schema, news, "text", "日本")
    expect(fieldNames(second.schema, news).filter((n) => !["title", "slug", "author", "body", "status"].includes(n))).toHaveLength(2)
  })

  it("removing a select's last option shows an issue", () => {
    const schema = updateField(sample(), news, "status", { id: "f_status", type: "select", options: [] })
    expect(issuesOf(schema).map((issue) => issue.path)).toEqual(["collections.news.fields.status.options"])
  })

  it("is empty for a valid schema", () => {
    expect(issuesOf(sample())).toEqual([])
  })
})

describe("moving and updating fields", () => {
  it("moveField reorders without changing settings", () => {
    const before = sample()
    const schema = moveField(before, news, "status", 0)
    expect(fieldNames(schema, news)).toEqual(["status", "title", "slug", "author", "body"])
    for (const name of fieldNames(before, news)) expect(field(schema, news, name)).toEqual(field(before, news, name))
    expect(fieldNames(moveField(before, news, "title", 3), news)).toEqual(["slug", "author", "body", "title", "status"])
    expect(fieldNames(moveField(before, news, "title", 99), news)).toEqual(["slug", "author", "body", "status", "title"])
    expect(fieldNames(moveField(before, news, "title", -5), news)).toEqual(["title", "slug", "author", "body", "status"])
  })

  it("updateField replaces a field in place and keeps its id", () => {
    const schema = updateField(sample(), news, "author", { type: "relation", to: "authors", many: true, label: "Writers" })
    expect(fieldNames(schema, news)).toEqual(["title", "slug", "author", "body", "status"])
    expect(field(schema, news, "author")).toEqual({ id: "f_author", type: "relation", to: "authors", many: true, label: "Writers" })
  })

  it("changeFieldType keeps the id, label and Required, and gives the new type its defaults", () => {
    const withUnique = updateField(sample(), news, "title", { type: "text", label: "Title", required: true, unique: true })
    const relation = changeFieldType(withUnique, news, "title", "relation")
    expect(fieldNames(relation, news)).toEqual(["title", "slug", "author", "body", "status"])
    expect(field(relation, news, "title")).toEqual({ id: "f_title", type: "relation", label: "Title", required: true, to: "news" })
    expect(field(changeFieldType(sample(), news, "status", "select"), news, "status")).toEqual(field(sample(), news, "status"))
    expect(field(changeFieldType(sample(), news, "status", "blocks"), news, "status")).toEqual({ id: "f_status", type: "blocks", allow: ["hero", "quote"] })
    expect(field(changeFieldType(sample(), news, "author", "select"), news, "author")).toEqual({ id: "f_author", type: "select", label: "Author", options: ["Option 1"] })
    expect(() => changeFieldType(sample(), hero, "heading", "blocks")).toThrow()
  })

  it("changeFieldType takes a slug's source away when it is no longer text", () => {
    const schema = changeFieldType(sample(), news, "title", "richtext")
    expect(field(schema, news, "slug")).toEqual({ id: "f_slug", type: "slug" })
    expect(issuesOf(schema)).toEqual([])
  })

  it("sets a type's label and icon, and clears them when empty", () => {
    const set = setTypeSettings(sample(), news, { label: "Stories", icon: "Article" })
    expect(set.collections.news).toMatchObject({ label: "Stories", icon: "Article" })
    const cleared = setTypeSettings(set, news, { label: "", icon: "" })
    expect(cleared.collections.news).not.toHaveProperty("label")
    expect(cleared.collections.news).not.toHaveProperty("icon")
    expect(setTypeSettings(set, news, { icon: "Star" }).collections.news).toMatchObject({ label: "Stories", icon: "Star" })
  })
})

describe("adding", () => {
  it("adds a type with an id, a derived name and no fields", () => {
    const { schema, name } = addType(sample(), "collections", "Café menu")
    expect(name).toBe("cafeMenu")
    expect(schema.collections.cafeMenu).toMatchObject({ label: "Café menu", fields: {} })
    expect(schema.collections.cafeMenu!.id).toMatch(/^c_[a-z0-9]{6}$/)
    expect(addType(sample(), "singletons", "Footer").schema.singletons!.footer!.id).toMatch(/^s_/)
    expect(addType({ collections: {} }, "blocks", "Quote").schema.blocks!.quote!.id).toMatch(/^b_/)
  })

  it("avoids a name that is taken", () => {
    const first = addType(sample(), "collections", "News")
    expect(first.name).toBe("news2")
    // Singletons and collections share their names
    expect(addType(sample(), "singletons", "Authors").name).toBe("authors2")
    // Blocks have a name space of their own
    expect(addType(sample(), "blocks", "News").name).toBe("news")
    expect(addType(sample(), "collections", "NEWS").name).toBe("news2")
  })

  it("adds fields with defaults", () => {
    const withSelect = addField(sample(), news, "select", "Kind")
    expect(field(withSelect.schema, news, "kind")).toMatchObject({ type: "select", options: ["Option 1"], label: "Kind" })
    const withRelation = addField(sample(), news, "relation", "Related")
    expect(field(withRelation.schema, news, "related")).toMatchObject({ type: "relation", to: "news" })
    const withBlocks = addField(sample(), { group: "singletons", name: "site" }, "blocks", "Content")
    expect(field(withBlocks.schema, { group: "singletons", name: "site" }, "content")).toMatchObject({ type: "blocks", allow: ["hero", "quote"] })
    expect(issuesOf(withSelect.schema)).toEqual([])
    expect(issuesOf(withRelation.schema)).toEqual([])
    expect(issuesOf(withBlocks.schema)).toEqual([])
    expect(fieldNames(withSelect.schema, news).at(-1)).toBe("kind")
  })

  it("adds a slug without a source, and every plain type", () => {
    let schema = sample()
    for (const type of ["text", "slug", "number", "richtext", "boolean", "date", "media", "json"] as const)
      schema = addField(schema, news, type, `Added ${type}`).schema
    expect(field(schema, news, "addedSlug")).toMatchObject({ type: "slug" })
    expect(field(schema, news, "addedSlug")).not.toHaveProperty("from")
    expect(issuesOf(schema)).toEqual([])
  })

  it("refuses to put a blocks field in a block", () => {
    expect(() => addField(sample(), hero, "blocks", "Nested")).toThrow()
  })

  it("avoids a field name that is taken", () => {
    const { schema, name } = addField(sample(), news, "text", "Title")
    expect(name).toBe("title2")
    expect(issuesOf(schema)).toEqual([])
  })

  it("new types and fields get ids that are unique in the schema", () => {
    let schema = sample()
    for (let i = 0; i < 60; i++) {
      schema = addType(schema, i % 3 === 0 ? "collections" : i % 3 === 1 ? "singletons" : "blocks", `Type ${i}`).schema
      schema = addField(schema, news, "text", `Field ${i}`).schema
    }
    const ids: string[] = []
    for (const group of [schema.collections, schema.singletons ?? {}, schema.blocks ?? {}])
      for (const type of Object.values(group)) {
        ids.push(type.id!)
        for (const f of Object.values(type.fields as Record<string, Field>)) ids.push(f.id!)
      }
    expect(new Set(ids).size).toBe(ids.length)
    expect(issuesOf(schema)).toEqual([])
  })
})

describe("the preview page", () => {
  const withPage = (previewUrl: string) => setTypeSettings(sample(), news, { previewUrl })
  const pageOf = (schema: SchemaDef) => schema.collections.news!.previewUrl

  it("is set, and an empty one is taken away", () => {
    expect(pageOf(withPage("/n/{slug}"))).toBe("/n/{slug}")
    expect(setTypeSettings(withPage("/n"), news, { previewUrl: "" })).toEqual(sample())
  })

  it("follows a field that is renamed, as one change", () => {
    const base = withPage("/n/{slug}/{title}")
    const renamed = renameField(base, news, "slug", "address")
    expect(pageOf(renamed)).toBe("/n/{address}/{title}")
    expect(countChanges(base, renamed)).toBe(1)
    expect(countChanges(base, setTypeSettings(renamed, news, { previewUrl: "/other/{address}" }))).toBe(2)
  })

  it("keeps a field that is deleted, so that its issue shows", () => {
    const without = deleteField(withPage("/n/{slug}"), news, "slug")
    expect(pageOf(without)).toBe("/n/{slug}")
    expect(issuesOf(without)).toEqual([{ path: "collections.news.previewUrl", message: 'has no field "slug"' }])
  })
})

describe("countChanges", () => {
  it("is 0 for equal schemas", () => {
    expect(countChanges(sample(), sample())).toBe(0)
    expect(countChanges(sample(), structuredClone(sample()))).toBe(0)
  })

  it("is 1 for a label change", () => {
    expect(countChanges(sample(), setTypeSettings(sample(), news, { label: "Stories" }))).toBe(1)
    expect(countChanges(sample(), updateField(sample(), news, "title", { type: "text", label: "Headline" }))).toBe(1)
  })

  it("is 1 for a reorder", () => {
    expect(countChanges(sample(), moveField(sample(), news, "status", 0))).toBe(1)
    expect(countChanges(sample(), moveField(moveField(sample(), news, "status", 0), news, "status", 4))).toBe(0)
  })

  it("is 2 for two added fields, and adding in the middle is not a reorder", () => {
    const one = addField(sample(), news, "text", "One").schema
    const two = addField(one, news, "text", "Two").schema
    expect(countChanges(sample(), two)).toBe(2)
    expect(countChanges(sample(), moveField(two, news, "two", 0))).toBe(2)
  })

  it("is 1 for a deleted type with fields, and for an added one", () => {
    const deleted = deleteType(sample(), { group: "collections", name: "authors" })
    // Authors is referenced, so remove the relation first
    expect("refusedBy" in deleted).toBe(true)
    const withoutRelation = deleteField(sample(), news, "author")
    const result = deleteType(withoutRelation, { group: "collections", name: "authors" })
    if (!("schema" in result)) throw new Error("refused")
    expect(countChanges(withoutRelation, result.schema)).toBe(1)
    expect(countChanges(result.schema, withoutRelation)).toBe(1)
  })

  it("counts a rename once, not once per reference", () => {
    const renamed = renameType(sample(), { group: "collections", name: "authors" }, "writers")
    expect(countChanges(sample(), renamed)).toBe(1)
    expect(countChanges(sample(), renameType(sample(), hero, "banner"))).toBe(1)
    expect(countChanges(sample(), renameField(sample(), news, "title", "headline"))).toBe(1)
  })

  it("counts a deleted field and a changed setting", () => {
    expect(countChanges(sample(), deleteField(sample(), news, "status"))).toBe(1)
    expect(countChanges(sample(), updateField(sample(), news, "status", { type: "select", options: ["Draft"] }))).toBe(1)
    // Deleting a slug's source changes the field and the slug
    expect(countChanges(sample(), deleteField(sample(), news, "title"))).toBe(2)
  })
})
