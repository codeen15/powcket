import type { SchemaDef } from "@powcket/schema"
import { expect, it } from "vitest"
import { menuSections, type MenuType } from "../src/schema/menu.ts"

const schema: SchemaDef = {
  collections: { news: { icon: "newspaper", fields: {} }, topics: { fields: {} }, people: { fields: {} } },
  singletons: { newsPage: { fields: {} }, site: { fields: {} } },
}
const names = (types: readonly MenuType[]) => types.map(({ kind, name }) => `${kind} ${name}`)
const shown = (menu: SchemaDef["menu"]) => {
  const { groups, collections, singletons } = menuSections({ ...schema, menu })
  return { groups: groups.map(({ label, icon, types }) => [label, icon, names(types)]), collections: names(collections), singletons: names(singletons) }
}

it("puts every type under its kind when there are no groups", () => {
  const all = { groups: [], collections: ["collection news", "collection topics", "collection people"], singletons: ["singleton newsPage", "singleton site"] }
  expect(shown(undefined)).toEqual(all)
  expect(shown([])).toEqual(all)
})

it("gives groups their types in the menu's order, and the rest to their kinds", () => {
  expect(
    shown([
      { label: "Us", items: ["site", "people"] },
      { label: "News", icon: "newspaper", items: ["newsPage", "news"] },
      { label: "Later", items: [] },
    ]),
  ).toEqual({
    groups: [
      ["Us", undefined, ["singleton site", "collection people"]],
      ["News", "newspaper", ["singleton newsPage", "collection news"]],
      ["Later", undefined, []],
    ],
    collections: ["collection topics"],
    singletons: [],
  })
})

it("never loses or repeats a type because of a mistake in a group", () => {
  const { groups, collections, singletons } = shown([
    { label: "One", items: ["nope", "toString", "news"] },
    { label: "Two", items: ["news"] },
  ])
  expect(groups).toEqual([["One", undefined, ["collection news"]], ["Two", undefined, []]])
  expect([...collections, ...singletons]).toHaveLength(4)
})
