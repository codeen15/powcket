import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it } from "vitest"
import type { JsonValue, RichText as RichTextValue } from "@powcket/schema"
import { RichText } from "../lib/RichText.tsx"

const html = (value: RichTextValue | null | undefined) => renderToStaticMarkup(<RichText value={value} />)
const doc = (...content: JsonValue[]): RichTextValue => ({ type: "doc", content })
const text = (value: string, marks?: JsonValue[]): JsonValue => ({ type: "text", text: value, ...(marks && { marks }) })
const link = (href: string) => text("here", [{ type: "link", attrs: { href } }])

describe("RichText", () => {
  it("renders nothing for an empty field", () => {
    expect(html(null)).toBe("")
    expect(html(undefined)).toBe("")
    expect(html({ type: "doc" })).toBe("")
  })

  it("renders the nodes and marks the editor writes", () => {
    const value = doc(
      { type: "heading", attrs: { level: 2 }, content: [text("Title")] },
      { type: "heading", attrs: { level: 3 }, content: [text("Part")] },
      { type: "paragraph", content: [text("a "), text("b", [{ type: "bold" }, { type: "italic" }]), { type: "hardBreak" }, text("c")] },
      { type: "bulletList", content: [{ type: "listItem", content: [{ type: "paragraph", content: [text("one")] }] }] },
      { type: "orderedList", attrs: { start: 3 }, content: [{ type: "listItem", content: [{ type: "paragraph", content: [text("three")] }] }] },
      { type: "blockquote", content: [{ type: "paragraph", content: [text("said")] }] },
    )
    expect(html(value)).toBe(
      "<h2>Title</h2><h3>Part</h3><p>a <em><strong>b</strong></em><br/>c</p>" +
        "<ul><li><p>one</p></li></ul><ol start=\"3\"><li><p>three</p></li></ol><blockquote><p>said</p></blockquote>",
    )
  })

  it("escapes text instead of reading it as HTML", () => {
    expect(html(doc({ type: "paragraph", content: [text("<script>alert(1)</script>")] }))).toBe(
      "<p>&lt;script&gt;alert(1)&lt;/script&gt;</p>",
    )
  })

  it("links only to web addresses, email addresses and paths on the site", () => {
    const rel = 'rel="noopener noreferrer nofollow"'
    for (const href of ["https://example.com/a", "http://example.com", "mailto:aisyah@example.com", "/news/a"])
      expect(html(doc({ type: "paragraph", content: [link(href)] }))).toBe(`<p><a href="${href}" ${rel}>here</a></p>`)
    for (const href of ["javascript:alert(1)", "//evil.example", "/\\evil.example", "data:text/html,x", ""])
      expect(html(doc({ type: "paragraph", content: [link(href)] }))).toBe("<p>here</p>")
  })

  it("keeps the text of unknown nodes and marks, and skips what isn't a node", () => {
    const value = doc(
      { type: "table", content: [{ type: "paragraph", content: [text("kept", [{ type: "glow" }])] }] },
      { type: "image", attrs: { src: "https://example.com/a.png" } },
      "loose text",
      null,
      { type: "paragraph", content: [{ type: "text", text: 5 }] },
    )
    expect(html(value)).toBe("<p>kept</p><p></p>")
  })
})
