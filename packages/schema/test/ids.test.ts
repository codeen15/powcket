import { expect, test } from "vitest"
import type { SchemaDef } from "../src/index.ts"
import { fillMissingIds, newId, parseSchema } from "../src/validate.ts"

test("newId makes unique ids with the prefix", () => {
  const taken = new Set<string>()
  const ids = Array.from({ length: 200 }, () => newId("f", taken))
  expect(new Set(ids).size).toBe(200)
  for (const id of ids) expect(id).toMatch(/^f_[a-z0-9]{6}$/)
  expect(taken).toEqual(new Set(ids))
})

test("fills missing ids and leaves others alone", () => {
  const schema: SchemaDef = {
    collections: { posts: { fields: { title: { type: "text" }, slug: { id: "f_slug", type: "slug" } } } },
    singletons: { site: { id: "s_site", fields: {} } },
    blocks: { hero: { fields: { heading: { type: "text" } } } },
  }
  const before = structuredClone(schema)
  const { schema: filled, added } = fillMissingIds(schema)
  expect(schema).toEqual(before)
  expect(added).toEqual(["collections.posts", "collections.posts.fields.title", "blocks.hero", "blocks.hero.fields.heading"])
  expect(filled.collections.posts!.id).toMatch(/^c_[a-z0-9]{6}$/)
  expect(filled.collections.posts!.fields.slug!.id).toBe("f_slug")
  expect(filled.singletons!.site!.id).toBe("s_site")
  parseSchema(filled)
  expect(fillMissingIds(filled)).toEqual({ schema: filled, added: [] })
})
