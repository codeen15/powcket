import { expect, test } from "vitest"
import type { MenuGroup, SchemaDef } from "../src/index.ts"
import { describeChange, diffSchemas, fillMissingIds, mergeSchemas, parseSchema, sameSchema, SchemaError } from "../src/validate.ts"

type Edit = (schema: any) => void
const none: Edit = () => {}

const base = (): any => ({
  collections: {
    news: { id: "c_news", fields: {} },
    topics: { id: "c_topics", fields: {} },
    people: { id: "c_people", fields: {} },
  },
  singletons: { newsPage: { id: "s_page", fields: {} } },
  blocks: { hero: { id: "b_hero", fields: {} } },
  menu: [
    { label: "News", icon: "newspaper", items: ["news", "topics", "newsPage"] },
    { label: "Company", items: ["people"] },
  ],
})

function edited(edit: Edit): any {
  const schema = base()
  edit(schema)
  return schema
}

function rename(object: any, from: string, to: string) {
  const entries = Object.entries(object)
  for (const key of Object.keys(object)) delete object[key]
  for (const [key, value] of entries) object[key === from ? to : key] = value
}

/** Renames a collection and follows it in the menu, as the builder and a careful hand do. */
const renameNews: Edit = (s) => {
  rename(s.collections, "news", "stories")
  s.menu[0].items[0] = "stories"
}
const deleteNews: Edit = (s) => {
  delete s.collections.news
  s.menu[0].items.shift()
}

function issuesOf(schema: unknown) {
  try {
    parseSchema(schema)
    return []
  } catch (error) {
    if (!(error instanceof SchemaError)) throw error
    return error.issues
  }
}

test("keeps groups of collections and singletons, by id", () => {
  expect(parseSchema(base()).menu).toEqual([
    { label: "News", icon: "newspaper", items: ["c_news", "c_topics", "s_page"] },
    { label: "Company", items: ["c_people"] },
  ])
})

test("a schema needs no groups, and a group needs no items", () => {
  expect(parseSchema(edited((s) => delete s.menu)).menu).toEqual([])
  expect(parseSchema(edited((s) => (s.menu = []))).menu).toEqual([])
  expect(parseSchema(edited((s) => (s.menu = [{ label: "Later", items: [] }]))).menu).toEqual([{ label: "Later", items: [] }])
})

test.each<[string, Edit, { path: string; message?: string }]>([
  ["an unknown item", (s) => s.menu[0].items.push("nope"), { path: "menu.0.items", message: 'there is no collection or singleton named "nope"' }],
  ["a block", (s) => s.menu[0].items.push("hero"), { path: "menu.0.items", message: 'there is no collection or singleton named "hero"' }],
  ["a name every object has", (s) => s.menu[0].items.push("toString"), { path: "menu.0.items" }],
  ["an item twice in a group", (s) => s.menu[0].items.push("news"), { path: "menu.0.items", message: 'has "news" twice' }],
  ["an item in two groups", (s) => s.menu[1].items.push("news"), { path: "menu.1.items", message: '"news" is already in "News"' }],
  ["an empty name", (s) => (s.menu[0].label = ""), { path: "menu.0.label", message: "needs a name" }],
  ["a name of spaces", (s) => (s.menu[0].label = "  "), { path: "menu.0.label", message: "needs a name" }],
  ["a long name", (s) => (s.menu[0].label = "x".repeat(61)), { path: "menu.0.label" }],
  ["a repeated name", (s) => (s.menu[1].label = "News"), { path: "menu.1.label", message: "is the name of another group" }],
  ["a name that only differs by spaces", (s) => (s.menu[1].label = "News "), { path: "menu.1.label", message: "is the name of another group" }],
  ["no items", (s) => delete s.menu[0].items, { path: "menu.0.items" }],
  ["an unknown setting", (s) => (s.menu[0].groups = []), { path: "menu.0.groups", message: "is not a known setting" }],
])("refuses %s", (_name, edit, issue) => {
  expect(issuesOf(edited(edit))).toEqual([expect.objectContaining(issue)])
})

test("a name may have 60 characters", () => {
  expect(issuesOf(edited((s) => (s.menu[0].label = "x".repeat(60))))).toEqual([])
})

test("filling in ids keeps the menu", () => {
  const schema = edited((s) => delete s.collections.news.id)
  expect(fillMissingIds(schema).schema.menu).toEqual(base().menu)
})

const CHANGED = "Change the menu groups"

test.each<[string, Edit, string[]]>([
  ["nothing", none, []],
  ["a new name", (s) => (s.menu[0].label = "Stories"), [CHANGED]],
  ["a new icon", (s) => (s.menu[1].icon = "users"), [CHANGED]],
  ["another order of groups", (s) => s.menu.reverse(), [CHANGED]],
  ["another order in a group", (s) => s.menu[0].items.reverse(), [CHANGED]],
  ["a type in another group", (s) => s.menu[1].items.push(s.menu[0].items.pop()), [CHANGED]],
  ["a type taken out", (s) => s.menu[0].items.pop(), [CHANGED]],
  ["a new group", (s) => s.menu.push({ label: "Later", items: [] }), [CHANGED]],
  ["no groups any more", (s) => delete s.menu, [CHANGED]],
  ["several edits, once", (s) => {
    s.menu.reverse()
    s.menu[0].label = "Us"
  }, [CHANGED]],
  ["only the rename of a type in a group", renameNews, ['Rename collection "news" to "stories"']],
  ["only the deletion of a type in a group", deleteNews, ['Delete collection "news"']],
  ["a new type in a group", (s) => {
    s.collections.jobs = { id: "c_jobs", fields: {} }
    s.menu[1].items.push("jobs")
  }, ['Add collection "jobs"', CHANGED]],
])("finds %s", (_name, edit, expected) => {
  expect(diffSchemas(parseSchema(base()), parseSchema(edited(edit))).map(describeChange)).toEqual(expected)
})

test("no groups and an empty list are the same", () => {
  const [without, empty] = [edited((s) => delete s.menu), edited((s) => (s.menu = []))]
  expect(diffSchemas(parseSchema(without), parseSchema(empty))).toEqual([])
  expect(sameSchema(without, empty)).toBe(true)
})

test("sameSchema notices the menu and its order, but not the order of a group's settings", () => {
  expect(sameSchema(base(), edited((s) => delete s.menu))).toBe(false)
  expect(sameSchema(base(), edited((s) => s.menu.reverse()))).toBe(false)
  expect(sameSchema(base(), edited((s) => s.menu[0].items.reverse()))).toBe(false)
  const moved = edited((s) => (s.menu[0] = { items: s.menu[0].items, icon: "newspaper", label: "News" }))
  expect(sameSchema(base(), moved)).toBe(true)
})

function merge(live: Edit, local: Edit, prefer?: "live" | "local", from: Edit = none) {
  const side = (edit: Edit): SchemaDef => {
    const schema = edited(from)
    edit(schema)
    parseSchema(schema)
    return schema
  }
  const result = mergeSchemas({ base: edited(from), live: side(live), local: side(local), prefer })
  if (result.conflicts.length === 0) parseSchema(result.schema)
  return { conflicts: result.conflicts, menu: result.schema.menu as MenuGroup[] | undefined, schema: result.schema as any }
}
const reorder: Edit = (s) => s.menu.reverse()
const relabel: Edit = (s) => (s.menu[0].label = "Stories")

test("takes the menu of the side that changed it", () => {
  const { menu } = base()
  expect(merge(reorder, none)).toMatchObject({ conflicts: [], menu: menu.toReversed() })
  expect(merge(none, reorder)).toMatchObject({ conflicts: [], menu: menu.toReversed() })
  expect(merge(reorder, reorder)).toMatchObject({ conflicts: [], menu: menu.toReversed() })
  expect(merge(reorder, (s) => (s.collections.people.icon = "user"))).toMatchObject({ conflicts: [], menu: menu.toReversed() })
  expect(merge((s) => delete s.menu, none).menu).toBeUndefined()
})

test("brings the first groups into a file that has none", () => {
  const { conflicts, menu } = merge((s) => (s.menu = base().menu), none, undefined, (s) => delete s.menu)
  expect(conflicts).toEqual([])
  expect(menu).toEqual(base().menu)
})

test("two different menus are one conflict, which prefer settles", () => {
  expect(merge(reorder, relabel).conflicts).toEqual([
    { path: "menu", live: edited(reorder).menu, local: edited(relabel).menu },
  ])
  expect(merge((s) => delete s.menu, relabel).conflicts).toEqual([{ path: "menu", live: undefined, local: edited(relabel).menu }])
  expect(merge(reorder, relabel, "live")).toMatchObject({ conflicts: [], menu: edited(reorder).menu })
  expect(merge(reorder, relabel, "local")).toMatchObject({ conflicts: [], menu: edited(relabel).menu })
})

test("a type renamed on the other side keeps its place", () => {
  for (const result of [merge(renameNews, reorder), merge(reorder, renameNews)]) {
    expect(result.conflicts).toEqual([])
    expect(result.menu![1]!.items).toEqual(["stories", "topics", "newsPage"])
  }
})

test("a type deleted on the other side leaves the menu", () => {
  for (const result of [merge(deleteNews, reorder), merge(reorder, deleteNews)]) {
    expect(result.conflicts).toEqual([])
    expect(result.menu).toEqual([
      { label: "Company", items: ["people"] },
      { label: "News", icon: "newspaper", items: ["topics", "newsPage"] },
    ])
  }
})
