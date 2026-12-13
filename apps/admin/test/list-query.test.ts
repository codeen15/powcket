import type { EntityDef } from "@powcket/schema"
import { expect, it } from "vitest"
import { countQuery, listQuery, parseListSearch, sortOf } from "../src/list/listQuery.ts"

const news: EntityDef = {
  fields: {
    title: { type: "text", required: true },
    category: { type: "select", options: ["Company", "Network", "Product"] },
    body: { type: "richtext" },
  },
}

it("builds the default query", () => {
  expect(listQuery(news, {})).toEqual({ stage: "draft", where: {}, orderBy: { updatedAt: "desc" }, limit: 25, offset: 0 })
})

it("combines search, a select filter, status and page", () => {
  expect(listQuery(news, { q: "fibre", "f.category": "Network", status: "changed", page: 3 })).toMatchObject({
    where: { title: { contains: "fibre" }, category: "Network" },
    status: "changed",
    offset: 50,
  })
})

it("drops filters for fields that no longer exist or are not selects", () => {
  expect(listQuery(news, { "f.gone": "x", "f.title": "y" }).where).toEqual({})
})

it("ignores a search when the collection has no title field", () => {
  expect(listQuery({ fields: { n: { type: "number" } } }, { q: "x" }).where).toEqual({})
})

it("sorts ascending, or descending with a leading minus", () => {
  expect(listQuery(news, { sort: "title" }).orderBy).toEqual({ title: "asc" })
  expect(listQuery(news, { sort: "-title" }).orderBy).toEqual({ title: "desc" })
  expect(listQuery(news, { sort: "updatedAt" }).orderBy).toEqual({ updatedAt: "asc" })
})

it("falls back to the default order for a field that cannot be sorted", () => {
  expect(listQuery(news, { sort: "gone" }).orderBy).toEqual({ updatedAt: "desc" })
  expect(listQuery(news, { sort: "-body" }).orderBy).toEqual({ updatedAt: "desc" })
  expect(sortOf(news, "-gone")).toEqual({ field: "updatedAt", dir: "desc" })
})

it("counts with the same filters and no paging", () => {
  const query = listQuery(news, { q: "a", status: "published", page: 2 })
  expect(countQuery(query)).toEqual({ where: { title: { contains: "a" } }, status: "published" })
  expect(countQuery(listQuery(news, {}))).toEqual({ where: {} })
})

it("reads the address leniently", () => {
  expect(parseListSearch({ q: 12, status: "bogus", sort: "", page: "2", "f.category": "Network", other: 1 })).toEqual({
    q: "12",
    page: 2,
    "f.category": "Network",
  })
  expect(parseListSearch({ page: 0, q: "  " })).toEqual({})
  expect(parseListSearch({ page: 1, status: "changed" })).toEqual({ status: "changed" })
})
