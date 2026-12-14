import { expect, test } from "vitest"
import { parsePath, parseText } from "../src/site/paths.ts"
import { escapeCss, escapeHtml, formatDate, jsonForScript } from "../src/site/values.ts"

const path = (names: string[], source: string, format?: string) => ({ names, format, source })
const BRACE = '"{" starts a path, such as {news.title}. Write \\{ for a brace.'

test("text with paths in it", () => {
  expect(parseText("By {post.author.name}, {post.day | long}")).toEqual({
    parts: ["By ", path(["post", "author", "name"], "{post.author.name}"), ", ", path(["post", "day"], "{post.day | long}", "long")],
    problems: [],
  })
  expect(parseText("{a}{b.c}").parts).toEqual([path(["a"], "{a}"), path(["b", "c"], "{b.c}")])
  expect(parseText("{ a.b|iso }").parts).toEqual([path(["a", "b"], "{ a.b|iso }", "iso")])
  expect(parseText("plain").parts).toEqual(["plain"])
  expect(parseText("").parts).toEqual([])
})

test("a brace that is text", () => {
  expect(parseText("a \\{b} c}")).toEqual({ parts: ["a {b} c}"], problems: [] })
  expect(parseText("\\\\")).toEqual({ parts: ["\\\\"], problems: [] })
})

test("a brace that starts nothing", () => {
  for (const text of ["{", "{}", "{a b}", "{a.}", "{.a}", "{1a}", "x {a"])
    expect(parseText(text).problems, text).toEqual([{ part: text.slice(text.indexOf("{")).replace(/^(\{[^}]*\}?).*$/, "$1"), message: BRACE }])
  expect(parseText("{a | shout}").problems).toEqual([
    { part: "{a | shout}", message: '"shout" isn\'t a format. Use short, medium, long, year or iso.' },
  ])
})

test("a path without braces", () => {
  expect(parsePath("article.cover")).toEqual(["article", "cover"])
  expect(parsePath(" a ")).toEqual(["a"])
  for (const wrong of ["", "a.", "{a}", "a b", "a-b"]) expect(parsePath(wrong), wrong).toBeNull()
})

test("escaping for HTML", () => {
  expect(escapeHtml(`<b class="x">'&'</b>`)).toBe("&lt;b class=&quot;x&quot;&gt;&#x27;&amp;&#x27;&lt;/b&gt;")
})

test("JSON that can't end its script", () => {
  const value = { a: "</script><!--", b: "\u2028\u2029", c: ["<", "&", ">"] }
  const json = jsonForScript(value)
  expect(json).not.toMatch(/[<>&\u2028\u2029]/)
  expect(JSON.parse(json)).toEqual(value)
})

test("CSS that can't end its declaration", () => {
  const css = escapeCss(`red;} body{background:url("x")} \\`)
  expect(css).not.toMatch(/[;{}"'()]|\\(?![0-9a-f]{1,6} )/i)
  expect(escapeCss("#cc0000")).toBe("#cc0000")
  expect(escapeCss("1.5rem")).toBe("1.5rem")
})

test("dates in the website's language and timezone", () => {
  const kl = { language: "en", timezone: "Asia/Kuala_Lumpur" }
  const late = "2026-12-15T17:00:00.000Z"
  expect(formatDate(late, "medium", kl)).toBe("Dec 16, 2026")
  expect(formatDate(late, "short", kl)).toBe("12/16/26")
  expect(formatDate(late, "long", kl)).toBe("December 16, 2026")
  expect(formatDate(late, "year", kl)).toBe("2026")
  expect(formatDate(late, "iso", kl)).toBe(late)
  expect(formatDate("2026-12-31T20:00:00.000Z", "year", kl)).toBe("2027")
  expect(formatDate(late, "long", { language: "ms", timezone: "UTC" })).toBe("15 Disember 2026")
})

test("a date without a time is that day everywhere", () => {
  for (const timezone of ["Pacific/Honolulu", "Asia/Kuala_Lumpur", "Pacific/Kiritimati"])
    expect(formatDate("2026-12-15", "medium", { language: "en", timezone })).toBe("Dec 15, 2026")
  expect(formatDate("2026-12-15", "iso", { language: "en", timezone: "UTC" })).toBe("2026-12-15")
})
