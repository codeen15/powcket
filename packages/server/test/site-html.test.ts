import { describe, expect, test } from "vitest"
import { parseHtml, type ElementNode, type HtmlNode } from "../src/site/html.ts"
import { formatProblem, SiteError } from "../src/site/problems.ts"

const problems = (text: string) => parseHtml("pages/a.html", text).problems.map(formatProblem)

/** The structure, short enough to compare: ["p", "text", ["b", "more"]]. */
const outline = (node: HtmlNode): unknown =>
  node.kind === "text" ? node.text : [node.tag, ...node.children.map(outline)]
const parsed = (text: string) => {
  const { nodes, problems } = parseHtml("pages/a.html", text)
  expect(problems).toEqual([])
  return nodes
}
const outlines = (text: string) => parsed(text).map(outline)
const first = (text: string) => parsed(text).find((node): node is ElementNode => node.kind === "element")!

describe("what a parser would silently change", () => {
  test("a tag that closes itself, which would swallow what comes after it", () => {
    expect(problems(`<p>x</p>\n  <news-card />`)).toEqual([
      "pages/a.html:2:3  <news-card> needs a closing tag. HTML has no <news-card />.",
    ])
    expect(problems(`<div/>`)).toEqual(["pages/a.html:1:1  <div> needs a closing tag. HTML has no <div />."])
    expect(problems(`<br/><img src="a.png" />`)).toEqual([])
    expect(problems(`<main><a-b/></main>`)).toEqual(["pages/a.html:1:7  <a-b> needs a closing tag. HTML has no <a-b />."])
  })

  test("something that HTML moves out of a table", () => {
    expect(problems(`<table><job-row></job-row></table>`)).toEqual([
      "pages/a.html:1:8  <job-row> can't be here: HTML moves it out of the <table>. Repeat a <tr> instead, with pw-each.",
    ])
    expect(problems(`<table><tr><job-cell>a</job-cell></tr></table>`)).toEqual([
      "pages/a.html:1:12  <job-cell> can't be here: HTML moves it out of the <table>. Repeat a <tr> instead, with pw-each.",
    ])
    expect(problems(`<table>{jobs.title}<tr><td>1</td></tr></table>`)).toEqual([
      "pages/a.html:1:8  This text can't be here: HTML moves it out of the <table>. Put it in a <td>.",
    ])
  })

  test("a paragraph that HTML ends early", () => {
    expect(problems(`<p>a<div>b</div></p>`)).toEqual(["pages/a.html:1:5  <div> can't be inside <p>: HTML ends the paragraph before it."])
    expect(problems(`<p>a<b>c</b>\n<ul><li>b</li></ul></p>`)).toEqual(["pages/a.html:2:1  <ul> can't be inside <p>: HTML ends the paragraph before it."])
  })

  test("tags that powcket writes itself", () => {
    expect(problems(`<body class="x">a</body>`)).toEqual(["pages/a.html:1:1  <body> isn't written here. powcket adds it around the page."])
    expect(problems(`<!-- <body> --><script>"<body>"</script><p title="a <body>">a</p>`)).toEqual([])
  })

  test("a closing tag without an opening one is harmless", () => {
    expect(problems(`a</section>`)).toEqual([])
  })

  test("all of them are listed, in order", () => {
    expect(problems(`<a-b/></a-b>\n<p><div>x</div></p>`).map((line) => line.split("  ")[0])).toEqual(["pages/a.html:1:1", "pages/a.html:2:4"])
  })
})

describe("what stays as it was written", () => {
  test("structure", () => {
    expect(outlines(`<main><h1>Hi <b>you</b></h1></main>`)).toEqual([["main", ["h1", "Hi ", ["b", "you"]]]])
    expect(outlines(`<ul><li>a<li>b</ul>`)).toEqual([["ul", ["li", "a"], ["li", "b"]]])
    expect(outlines(`<table><tr><td>1</td></tr></table>`)).toEqual([["table", ["tbody", ["tr", ["td", "1"]]]]])
    expect(outlines(`<tr><td>1</td></tr>`)).toEqual([["tr", ["td", "1"]]])
    expect(outlines(`<select><option>a</option></select>`)).toEqual([["select", ["option", "a"]]])
    expect(outlines(`<p>a<p>b`)).toEqual([["p", "a"], ["p", "b"]])
    expect(outlines(`<noscript><img src="a.png"></noscript>`)).toEqual([["noscript", ["img"]]])
    expect(outlines(`<template><b>x</b></template>`)).toEqual([["template", ["b", "x"]]])
    expect(outlines(`a<!-- note -->b`)).toEqual(["a", "b"])
    expect(outlines(`<p>a &amp; b&nbsp;c</p>`)).toEqual([["p", "a & b\u00a0c"]])
  })

  test("names in SVG keep their capitals", () => {
    const svg = first(`<svg viewBox="0 0 1 1" xlink:href="#a"><linearGradient id="a"/><path d="M0"/></svg>`)
    expect(svg.attributes.map(({ name, value }) => [name, value])).toEqual([["viewBox", "0 0 1 1"], ["xlink:href", "#a"]])
    expect(outline(svg)).toEqual(["svg", ["linearGradient"], ["path"]])
  })

  test("scripts and styles are raw", () => {
    const [script, style] = parsed(`<script>if (a < b && c) { "&amp;" }</script><style>a > b { }</style>`) as ElementNode[]
    expect(script!.children).toMatchObject([{ kind: "text", raw: true, text: `if (a < b && c) { "&amp;" }` }])
    expect(style!.children).toMatchObject([{ kind: "text", raw: true, text: "a > b { }" }])
    expect(first("<p>x</p>").children).toMatchObject([{ raw: false }])
  })
})

test("names of attributes as they were written", () => {
  expect(first(`<news-card heroImage="a" class="b"></news-card>`).attributes.map(({ name, written }) => [name, written])).toEqual([
    ["heroimage", "heroImage"],
    ["class", "class"],
  ])
})

describe("places", () => {
  test("of elements, attributes and parts of a text", () => {
    const text = `<main>\r\n  <p>😀 {a.b}</p>\r\n  <a class="x"\r\n     href="{c.d}">y</a>\r\n</main>`
    const [p, a] = first(text).children.filter((node): node is ElementNode => node.kind === "element")
    expect(p!.place).toEqual({ file: "pages/a.html", line: 2, column: 3 })
    const inner = p!.children[0]!
    expect(inner.kind === "text" && inner.placeOf("{a.b}")).toEqual({ file: "pages/a.html", line: 2, column: 9 })
    expect(a!.attributes[1]!.place).toEqual({ file: "pages/a.html", line: 4, column: 6 })
  })

  test("a part that was written with entities is at the start of its text", () => {
    const inner = first(`<p>a &#123;b}</p>`).children[0]!
    expect(inner.kind === "text" && inner.placeOf("{b}")).toEqual({ file: "pages/a.html", line: 1, column: 4 })
  })
})

test("an error lists every problem, sorted by file and place", () => {
  const at = (file: string, line: number, column: number, message: string) => ({ file, line, column, message })
  const error = new SiteError([at("b.html", 1, 1, "last"), at("a.html", 10, 1, "third"), at("a.html", 2, 9, "second"), at("a.html", 2, 1, "first")])
  expect(error.message).toBe("a.html:2:1  first\na.html:2:9  second\na.html:10:1  third\nb.html:1:1  last")
  expect(error.problems[0]!.message).toBe("first")
})
