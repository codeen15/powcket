import { describe, expect, it } from "vitest"
import type { JsonValue, RichText } from "@powcket/schema"
import { isAllowedLink, toHTML } from "../src/richtext.ts"

const doc = (...content: JsonValue[]): RichText => ({ type: "doc", content })
const text = (value: string, marks?: JsonValue[]): JsonValue => ({ type: "text", text: value, ...(marks && { marks }) })
const paragraph = (...content: JsonValue[]): JsonValue => ({ type: "paragraph", content })
const link = (href: string, label = "here") => text(label, [{ type: "link", attrs: { href } }])
const rel = 'rel="noopener noreferrer nofollow"'

describe("toHTML", () => {
  it("renders nothing for an empty field", () => {
    expect(toHTML(null)).toBe("")
    expect(toHTML(undefined)).toBe("")
    expect(toHTML({ type: "doc" })).toBe("")
    expect(toHTML(doc())).toBe("")
  })

  it("renders the nodes and marks the editor writes", () => {
    const value = doc(
      { type: "heading", attrs: { level: 2 }, content: [text("Title")] },
      { type: "heading", attrs: { level: 3 }, content: [text("Part")] },
      paragraph(text("a "), text("b", [{ type: "bold" }, { type: "italic" }]), { type: "hardBreak" }, text("c")),
      { type: "bulletList", content: [{ type: "listItem", content: [paragraph(text("one"))] }] },
      { type: "orderedList", attrs: { start: 3 }, content: [{ type: "listItem", content: [paragraph(text("three"))] }] },
      { type: "blockquote", content: [paragraph(text("said"))] },
    )
    expect(toHTML(value)).toBe(
      "<h2>Title</h2><h3>Part</h3><p>a <em><strong>b</strong></em><br>c</p>" +
        '<ul><li><p>one</p></li></ul><ol start="3"><li><p>three</p></li></ol><blockquote><p>said</p></blockquote>',
    )
  })

  it("renders a heading without a known level as h2, and leaves out an ordered list's start of 1", () => {
    const value = doc(
      { type: "heading", content: [text("A")] },
      { type: "heading", attrs: { level: 1 }, content: [text("B")] },
      { type: "heading", attrs: { level: "3" }, content: [text("C")] },
      { type: "orderedList", attrs: { start: 1 }, content: [] },
      { type: "orderedList", attrs: { start: "4" }, content: [] },
    )
    expect(toHTML(value)).toBe("<h2>A</h2><h2>B</h2><h2>C</h2><ol></ol><ol></ol>")
  })

  it("escapes text instead of reading it as HTML", () => {
    expect(toHTML(doc(paragraph(text("<script>alert(1)</script> & \"quotes\" 'too'"))))).toBe(
      "<p>&lt;script&gt;alert(1)&lt;/script&gt; &amp; &quot;quotes&quot; &#x27;too&#x27;</p>",
    )
  })

  it("escapes a link's address", () => {
    expect(toHTML(doc(paragraph(link('https://example.com/?a=1&b="2"'))))).toBe(
      `<p><a href="https://example.com/?a=1&amp;b=&quot;2&quot;" ${rel}>here</a></p>`,
    )
  })

  it("links only to web addresses, email addresses and paths on the site", () => {
    for (const href of ["https://example.com/a", "http://example.com", "mailto:aisyah@example.com", "/news/a"])
      expect(toHTML(doc(paragraph(link(href))))).toBe(`<p><a href="${href}" ${rel}>here</a></p>`)
    for (const href of ["javascript:alert(1)", "//evil.example", "/\\evil.example", "data:text/html,x", ""])
      expect(toHTML(doc(paragraph(link(href))))).toBe("<p>here</p>")
    expect(toHTML(doc(paragraph(text("x", [{ type: "link" }]), text("y", [{ type: "link", attrs: { href: 5 } }]))))).toBe(
      "<p>xy</p>",
    )
  })

  it("keeps the text of unknown nodes and marks, and skips what isn't a node", () => {
    const value = doc(
      { type: "table", content: [paragraph(text("kept", [{ type: "glow" }]))] },
      { type: "image", attrs: { src: "https://example.com/a.png" } },
      "loose text",
      null,
      [paragraph(text("in an array"))],
      paragraph({ type: "text", text: 5 }),
    )
    expect(toHTML(value)).toBe("<p>kept</p><p></p>")
  })
})

describe("isAllowedLink", () => {
  it("allows web addresses, email addresses and paths on the site, and nothing else", () => {
    expect(["https://a.example", "HTTP://a.example/x", "mailto:a@b.example", "/", "/news?a=1"].map(isAllowedLink)).toEqual([
      true,
      true,
      true,
      true,
      true,
    ])
    expect(["javascript:x", "//a.example", "/\\a.example", "https://a b.example", "news/a", "ftp://a.example"].map(isAllowedLink)).toEqual([
      false,
      false,
      false,
      false,
      false,
      false,
    ])
  })
})

it("exposes only toHTML and isAllowedLink, so the tree it draws from can change", async () => {
  expect(Object.keys(await import("../src/richtext.ts")).sort()).toEqual(["isAllowedLink", "toHTML"])
})

it("writes an ordered list's start only when it is a whole number other than 1", () => {
  const list = (start: unknown) => ({ type: "orderedList", attrs: { start }, content: [] }) as never
  expect([2, 0, -1, Number.NaN, Infinity, 2.5, null].map((start) => toHTML(doc(list(start))))).toEqual([
    '<ol start="2"></ol>',
    '<ol start="0"></ol>',
    '<ol start="-1"></ol>',
    "<ol></ol>",
    "<ol></ol>",
    "<ol></ol>",
    "<ol></ol>",
  ])
})
