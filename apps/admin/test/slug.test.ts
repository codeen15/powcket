import { slugify as schemaSlugify } from "@powcket/schema/validate"
import { expect, it } from "vitest"
import { followsSource, slugify } from "../src/fields/slug.ts"

const slug = { type: "slug", from: "title" } as const

it("makes the same slugs as the server", () => {
  expect(slugify).toBe(schemaSlugify)
  expect(slugify("Hello, World!")).toBe("hello-world")
})

it("follows its source while it is not edited and not published", () => {
  expect(followsSource({ title: "Hello" }, slug, false, false)).toBe(true)
})

it("stops after a manual edit", () => {
  expect(followsSource({ title: "Hello" }, slug, false, true)).toBe(false)
})

it("stops once the entry has been published", () => {
  expect(followsSource({ title: "Hello" }, slug, true, false)).toBe(false)
})

it("has nothing to follow without a source", () => {
  expect(followsSource({ title: "Hello" }, { type: "slug" }, false, false)).toBe(false)
})

it("does not follow a source that is not text", () => {
  expect(followsSource({ title: 12 }, slug, false, false)).toBe(false)
  expect(followsSource({}, slug, false, false)).toBe(true)
  expect(followsSource({ title: null }, slug, false, false)).toBe(true)
})
