import type { SchemaDef } from "@powcket/schema"
import { expect, it } from "vitest"
import { addType, countChanges, deleteType, issuesOf, renameType, setTypeSettings } from "../src/builder/draft.ts"
import { addGroup, deleteGroup, groupOf, moveGroup, moveType, placeTypes, setGroup } from "../src/builder/menu.ts"

const schema: SchemaDef = {
  collections: {
    news: { id: "c_news", fields: {} },
    topics: { id: "c_topics", fields: {} },
    people: { id: "c_people", fields: {} },
  },
  singletons: { newsPage: { id: "s_page", fields: {} } },
  blocks: { news: { id: "b_news", fields: {} } },
  menu: [
    { label: "News", icon: "newspaper", items: ["news", "topics", "newsPage"] },
    { label: "Company", items: ["people"] },
  ],
}
const { menu: _menu, ...plain } = schema
const before = structuredClone(schema)
const items = (result: SchemaDef) => result.menu?.map((group) => group.items)

it("adds a group at the end, with types taken from other groups", () => {
  expect(addGroup(plain, "News").menu).toEqual([{ label: "News", items: [] }])
  const added = addGroup(schema, " Pages ", ["newsPage"])
  expect(added.menu!.at(-1)).toEqual({ label: "Pages", items: ["newsPage"] })
  expect(items(added)).toEqual([["news", "topics"], ["people"], ["newsPage"]])
  expect(schema).toEqual(before)
})

it("renames a group and changes its icon", () => {
  expect(setGroup(schema, 1, { label: "Us" }).menu![1]).toEqual({ label: "Us", items: ["people"] })
  expect(setGroup(schema, 1, { icon: "users" }).menu![1]).toEqual({ label: "Company", icon: "users", items: ["people"] })
  expect(setGroup(schema, 0, { icon: undefined }).menu![0]).toEqual({ label: "News", items: ["news", "topics", "newsPage"] })
  expect(setGroup(schema, 0, { label: "Stories" }).menu![0]).toMatchObject({ icon: "newspaper" })
})

it("deletes a group but not its types, and the list with the last one", () => {
  const one = deleteGroup(schema, 0)
  expect(one.menu).toEqual([schema.menu![1]])
  expect(one.collections).toEqual(schema.collections)
  expect(deleteGroup(one, 0)).not.toHaveProperty("menu")
  expect(countChanges(plain, deleteGroup(addGroup(plain, "News"), 0))).toBe(0)
})

it("moves groups, and types in a group", () => {
  expect(moveGroup(schema, 0, 1).menu!.map(({ label }) => label)).toEqual(["Company", "News"])
  expect(moveGroup(schema, 1, 0).menu!.map(({ label }) => label)).toEqual(["Company", "News"])
  expect(items(moveType(schema, 0, "newsPage", 0))![0]).toEqual(["newsPage", "news", "topics"])
  expect(items(moveType(schema, 0, "news", 2))![0]).toEqual(["topics", "newsPage", "news"])
})

it("puts types in one group, or in none", () => {
  expect(items(placeTypes(schema, ["newsPage", "news"], 1))).toEqual([["topics"], ["people", "newsPage", "news"]])
  expect(items(placeTypes(schema, ["news"], null))).toEqual([["topics", "newsPage"], ["people"]])
  expect(placeTypes(plain, ["news"], null)).toEqual(plain)
})

it("finds a type's group", () => {
  expect(groupOf(schema, "people")).toBe(1)
  expect(groupOf(schema, "nope")).toBeNull()
  expect(groupOf(plain, "news")).toBeNull()
})

it("a renamed type keeps its place, and a deleted one leaves", () => {
  const renamed = renameType(schema, { group: "collections", name: "news" }, "stories")
  expect(items(renamed)![0]).toEqual(["stories", "topics", "newsPage"])
  expect(issuesOf(renamed)).toEqual([])
  const deleted = deleteType(schema, { group: "singletons", name: "newsPage" })
  if (!("schema" in deleted)) throw new Error("refused")
  expect(items(deleted.schema)).toEqual([["news", "topics"], ["people"]])
  expect(issuesOf(deleted.schema)).toEqual([])
})

it("a block with a type's name leaves the menu alone", () => {
  const ref = { group: "blocks", name: "news" } as const
  expect(renameType(schema, ref, "stories").menu).toEqual(schema.menu)
  const deleted = deleteType(schema, ref)
  expect("schema" in deleted && deleted.schema.menu).toEqual(schema.menu)
})

it("counts the menu as one change, and not again for a renamed or deleted type", () => {
  expect(countChanges(schema, moveGroup(setGroup(schema, 0, { label: "Stories" }), 0, 1))).toBe(1)
  expect(countChanges(plain, addGroup(plain, "News"))).toBe(1)
  expect(countChanges(plain, { ...plain, menu: [] })).toBe(0)
  expect(countChanges(schema, renameType(schema, { group: "collections", name: "news" }, "stories"))).toBe(1)
  const deleted = deleteType(schema, { group: "collections", name: "people" })
  expect("schema" in deleted && countChanges(schema, deleted.schema)).toBe(1)
  const added = addType(schema, "collections", "Jobs")
  expect(countChanges(schema, placeTypes(added.schema, [added.name], 1))).toBe(2)
  expect(countChanges(schema, setTypeSettings(schema, { group: "collections", name: "news" }, { icon: "star" }))).toBe(1)
})
