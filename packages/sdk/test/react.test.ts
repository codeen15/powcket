import { createElement, type ReactNode } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { afterEach, expect, it, vi } from "vitest"
import { Blocks } from "../src/react.ts"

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
