import { createElement, type ReactNode } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { afterEach, describe, expect, it, vi } from "vitest"
import type { JsonValue, RichText as RichTextValue } from "@powcket/schema"
import { Blocks, RichText } from "../src/react.ts"
import { toHTML } from "../src/richtext.ts"

type Item = { id: string; type: string; text?: string }
const Hero = (props: Item) => createElement("h1", null, props.text)
const Quote = (props: Item) => createElement("blockquote", null, props.text)
const render = (value: readonly Item[] | null | undefined): string =>
  renderToStaticMarkup(createElement(Blocks, { value: value as never, components: { hero: Hero, quote: Quote } as never }) as ReactNode)

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
})

it("renders each block with its component, in order", () => {
  const html = render([
    { id: "a", type: "quote", text: "Second" },
    { id: "b", type: "hero", text: "First" },
    { id: "c", type: "quote", text: "Third" },
  ])
  expect(html).toBe("<blockquote>Second</blockquote><h1>First</h1><blockquote>Third</blockquote>")
})

it("renders nothing for null or undefined", () => {
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
  expect(render(null)).toBe("")
  expect(render(undefined)).toBe("")
  expect(render([])).toBe("")
  expect(warn).not.toHaveBeenCalled()
})

it("skips a block type it has no component for, and warns outside production", () => {
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
  const items = [
    { id: "a", type: "hero", text: "Kept" },
    { id: "b", type: "newThing" },
  ]
  vi.stubEnv("NODE_ENV", "development")
  expect(render(items)).toBe("<h1>Kept</h1>")
  expect(warn).toHaveBeenCalledTimes(1)
  expect(warn.mock.calls[0]![0]).toContain("newThing")

  warn.mockClear()
  vi.stubEnv("NODE_ENV", "production")
  expect(render(items)).toBe("<h1>Kept</h1>")
  expect(warn).not.toHaveBeenCalled()
})

it("does not mistake an inherited property for a component", () => {
  vi.spyOn(console, "warn").mockImplementation(() => {})
  expect(render([{ id: "a", type: "constructor" }])).toBe("")
})

describe("RichText", () => {
  const text = (value: string, marks?: JsonValue[]): JsonValue => ({ type: "text", text: value, ...(marks && { marks }) })
  const rich = (value: RichTextValue | null | undefined): string => renderToStaticMarkup(createElement(RichText, { value }) as ReactNode)

  it("renders nothing for an empty field", () => {
    expect(rich(null)).toBe("")
    expect(rich(undefined)).toBe("")
    expect(rich({ type: "doc" })).toBe("")
  })

  it("draws the same markup as toHTML, as React elements", () => {
    const value: RichTextValue = {
      type: "doc",
      content: [
        { type: "heading", attrs: { level: 2 }, content: [text("Title")] },
        { type: "heading", attrs: { level: 3 }, content: [text("Part")] },
        { type: "bulletList", content: [{ type: "listItem", content: [{ type: "paragraph", content: [text("mail", [{ type: "link", attrs: { href: "mailto:aisyah@example.com" } }])] }] }] },
        { type: "paragraph", content: [text("a <b> & \"c\" 'd' "), text("e", [{ type: "bold" }, { type: "italic" }]), { type: "hardBreak" }, text("f")] },
        { type: "orderedList", attrs: { start: 3 }, content: [{ type: "listItem", content: [{ type: "paragraph", content: [text("three")] }] }] },
        { type: "blockquote", content: [{ type: "paragraph", content: [text("go", [{ type: "link", attrs: { href: "/news?a=1&b=2" } }])] }] },
        { type: "paragraph", content: [text("bad", [{ type: "link", attrs: { href: "javascript:alert(1)" } }])] },
        { type: "table", content: [{ type: "paragraph", content: [text("kept")] }] },
      ],
    }
    expect(rich(value).replaceAll("<br/>", "<br>")).toBe(toHTML(value))
    expect(rich(value)).toContain('<a href="/news?a=1&amp;b=2" rel="noopener noreferrer nofollow">go</a>')
  })
})
