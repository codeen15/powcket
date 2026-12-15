import { createHash } from "node:crypto"
import { describe, expect, test } from "vitest"
import { checkSite } from "../src/site/check.ts"
import { createReader } from "../src/site/content.ts"
import { formatProblem } from "../src/site/problems.ts"
import { readSite, type SiteConfig } from "../src/site/read.ts"
import { addressesOf, renderPage, type Rendered } from "../src/site/render.ts"
import type { PagePlan } from "../src/site/plan.ts"
import { encodeAddress, redirectPage, robots, sitemap, sitemapEntries, siteWarnings, toDocument } from "../src/site/seo.ts"
import { jsonForScript } from "../src/site/values.ts"
import { blog } from "./fixtures.ts"
import { fakeSource, writeSite, type Content } from "./site.ts"

const cover = { id: "f1", url: "https://files.example.com/files/f1/bike.png", name: "bike.png", type: "image/png", size: 3, width: 640, height: 480, alt: "A bike" }
const post = (slug: string, more: Record<string, unknown> = {}) => ({
  id: slug,
  title: `Post ${slug}`,
  slug,
  kind: "news",
  cover: null,
  day: null,
  createdAt: "2026-12-01T00:00:00.000Z",
  updatedAt: "2026-12-02T00:00:00.000Z",
  publishedAt: "2026-12-03T00:00:00.000Z",
  ...more,
})
const config: SiteConfig = { name: "Kopi", url: "https://www.example.com", language: "ms", timezone: "Asia/Kuala_Lumpur", image: undefined, index: true, files: "link" }

/** Reads, checks and draws every page at every address. */
async function build(files: Record<string, string>, content: Content = {}, settings: Partial<SiteConfig> = {}) {
  const json = { ...config, ...settings }
  const { site, problems: read } = await readSite(await writeSite({ "site.json": JSON.stringify(json), ...files }))
  const { plan, problems } = checkSite(site, blog)
  expect([...read, ...problems].map(formatProblem)).toEqual([])
  const reader = createReader(fakeSource(content))
  const pages: { page: PagePlan; rendered: Rendered }[] = []
  for (const page of plan.pages) for (const at of (await addressesOf(page, reader)).pages) pages.push({ page, rendered: await renderPage(plan, page, at, reader) })
  const documentOf = (address: string, extras = { files: (url: string) => url }) => {
    const found = pages.find(({ rendered }) => rendered.address === address)!
    return toDocument(plan, found.page, found.rendered, extras)
  }
  return { plan, pages, documentOf }
}
const articlePage = (attributes = "") =>
  `<pw-page each="post in posts" layout="none" title="{post.title}" description="Kopi & teh" image="{post.cover}" type="article"${attributes}><pw-head><link rel="preconnect" href="https://fonts.example.com"></pw-head><h1>{post.title}</h1></pw-page>`

describe("the document", () => {
  test("of an article", async () => {
    const styles = ".a { color: red }"
    const { documentOf } = await build({ "styles.css": styles, "pages/news/[slug].html": articlePage() }, { collections: { posts: [post("kopi-ō", { title: `Kopi "O"`, cover })] } })
    const version = createHash("sha256").update(styles).digest("hex").slice(0, 8)
    const data = {
      "@context": "https://schema.org",
      "@type": "Article",
      headline: `Kopi "O"`,
      description: "Kopi & teh",
      image: [cover.url],
      datePublished: "2026-12-03T00:00:00.000Z",
      dateModified: "2026-12-02T00:00:00.000Z",
    }
    expect(documentOf("/news/kopi-ō")).toBe(`<!DOCTYPE html>
<html lang="ms">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Kopi &quot;O&quot;</title>
<meta name="description" content="Kopi &amp; teh">
<link rel="canonical" href="https://www.example.com/news/kopi-%C5%8D">
<meta property="og:title" content="Kopi &quot;O&quot;">
<meta property="og:description" content="Kopi &amp; teh">
<meta property="og:type" content="article">
<meta property="og:url" content="https://www.example.com/news/kopi-%C5%8D">
<meta property="og:image" content="${cover.url}">
<meta property="og:site_name" content="Kopi">
<meta name="twitter:card" content="summary_large_image">
<link rel="stylesheet" href="/styles.css?v=${version}">
<script type="application/ld+json">${jsonForScript(data)}</script>
<link rel="preconnect" href="https://fonts.example.com">
</head>
<body>
<h1>Kopi &quot;O&quot;</h1>
</body>
</html>
`)
  })

  test("an article's date, and nothing empty", async () => {
    const { documentOf } = await build(
      { "pages/news/[slug].html": `<pw-page each="post in posts" type="article" date="{post.day}"></pw-page>` },
      { collections: { posts: [post("a", { day: "2020-05-01T00:00:00.000Z" })] } },
    )
    const html = documentOf("/news/a")
    expect(html).toContain(`<title>Kopi</title>`)
    expect(html).toContain(`<meta name="twitter:card" content="summary">`)
    expect(html).not.toMatch(/description|og:image|styles\.css/)
    const data = JSON.parse(/application\/ld\+json">(.*?)<\/script>/.exec(html)![1]!)
    expect(data).toEqual({ "@context": "https://schema.org", "@type": "Article", headline: "Kopi", datePublished: "2020-05-01T00:00:00.000Z", dateModified: "2026-12-02T00:00:00.000Z" })
  })

  test("the home page is the website, with the image from site.json", async () => {
    const { documentOf } = await build({ "pages/index.html": `<pw-page title="Home"></pw-page>` }, {}, { image: "share me.png" })
    const html = documentOf("/")
    expect(html).toContain(`<link rel="canonical" href="https://www.example.com/">`)
    expect(html).toContain(`<meta property="og:image" content="https://www.example.com/share%20me.png">`)
    expect(html).toContain(`<script type="application/ld+json">${jsonForScript({ "@context": "https://schema.org", "@type": "WebSite", name: "Kopi", url: "https://www.example.com/" })}</script>`)
  })

  test("files that were copied are linked on this website", async () => {
    const { documentOf } = await build({ "pages/news/[slug].html": articlePage() }, { collections: { posts: [post("a", { cover })] } })
    expect(documentOf("/news/a", { files: () => "/files/f1-bike.png" })).toContain(`<meta property="og:image" content="https://www.example.com/files/f1-bike.png">`)
  })

  test("without an address for the website, no tags that need one", async () => {
    const { documentOf } = await build({ "pages/index.html": `<pw-page image="share.png"></pw-page>` }, {}, { url: undefined })
    const html = documentOf("/")
    expect(html).not.toMatch(/canonical|og:url|og:image|"url"/)
    expect(html).toContain(`"@type":"WebSite"`)
  })

  test("what dev adds at the end", async () => {
    const { plan, pages } = await build({ "pages/index.html": `<pw-page><p>a</p></pw-page>` })
    expect(toDocument(plan, pages[0]!.page, pages[0]!.rendered, { files: (url) => url, bodyEnd: "<script>reload()</script>" })).toContain(
      "<body>\n<p>a</p><script>reload()</script>\n</body>",
    )
  })
})

describe("search engines", () => {
  test("a page kept out", async () => {
    const { pages, documentOf } = await build({ "pages/index.html": "<pw-page></pw-page>", "pages/hidden.html": "<pw-page noindex></pw-page>", "pages/404.html": "<pw-page></pw-page>" })
    expect(documentOf("/hidden")).toContain(`<meta name="robots" content="noindex">`)
    expect(documentOf("/")).not.toContain("robots")
    expect(sitemapEntries(config, pages).map((entry) => entry.address)).toEqual(["/"])
  })

  test("the whole website kept out", async () => {
    const { pages, documentOf } = await build({ "pages/index.html": "<pw-page></pw-page>" }, {}, { index: false })
    expect(documentOf("/")).toContain(`<meta name="robots" content="noindex">`)
    expect(sitemapEntries({ ...config, index: false }, pages)).toEqual([])
    expect(robots({ ...config, index: false })).toBe("User-agent: *\nDisallow: /\n")
    expect(robots(config)).toBe("User-agent: *\nAllow: /\n\nSitemap: https://www.example.com/sitemap.xml\n")
  })

  test("the sitemap", async () => {
    const { pages } = await build(
      { "pages/index.html": "<pw-page></pw-page>", "pages/berita/[slug].html": `<pw-page each="post in posts"></pw-page>` },
      { collections: { posts: [post("咖啡")] } },
    )
    const entries = sitemapEntries(config, pages)
    expect(entries).toEqual([
      { address: "/", changed: undefined },
      { address: "/berita/咖啡", changed: "2026-12-02T00:00:00.000Z" },
    ])
    expect(sitemap({ ...config, url: "https://www.example.com/a&b" }, entries)).toBe(`<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
<url><loc>https://www.example.com/a&amp;b/</loc></url>
<url><loc>https://www.example.com/a&amp;b/berita/%E5%92%96%E5%95%A1</loc><lastmod>2026-12-02T00:00:00.000Z</lastmod></url>
</urlset>
`)
  })

  test("addresses are encoded part by part", () => {
    expect(encodeAddress("/berita/kopi ō/a?b#c")).toBe("/berita/kopi%20%C5%8D/a%3Fb%23c")
    expect(encodeAddress("/")).toBe("/")
  })

  test("a page at an old address", () => {
    const html = redirectPage(config, `/news/a"b<c`)
    expect(html).toContain(`<meta http-equiv="refresh" content="0; url=/news/a%22b%3Cc">`)
    expect(html).toContain(`<link rel="canonical" href="https://www.example.com/news/a%22b%3Cc">`)
    expect(html).toContain(`<a href="/news/a%22b%3Cc">`)
    expect(html).toContain(`<meta name="robots" content="noindex">`)
    expect(redirectPage({ ...config, url: undefined }, "/a")).not.toContain("canonical")
  })
})

describe("warnings", () => {
  test("each one, where it is", async () => {
    const { pages } = await build(
      {
        "pages/index.html": `<pw-page title="Home" description="d"><h1>a</h1><a href="/about/">a</a><a href="/about#x">b</a><a href="/about?q=1">c</a>\n<a href="/abuot">d</a><img src="/a.png"><img alt="" src="/a.png"><a href="/news/kopi-%C5%8D">e</a><a href="/favicon.svg">f</a><a href="https://x.example/abuot">g</a></pw-page>`,
        "pages/about.html": `<pw-page title="About"><h1>a</h1><h1>b</h1></pw-page>`,
        "pages/news.html": `<pw-page title="News" description="d"><h1>x</h1></pw-page>`,
        "pages/archive.html": `<pw-page title="News" description="d"><h1>x</h1></pw-page>`,
        "pages/404.html": `<pw-page title="Not found"><h1>x</h1></pw-page>`,
        "pages/news/[slug].html": `<pw-page each="post in posts" title="{post.title}" description="{post.kind}"><h1>t</h1><img src="{post.cover}"></pw-page>`,
        "pages/empty.html": `<pw-page description="d"></pw-page>`,
      },
      { collections: { posts: [post("kopi-ō", { kind: null, cover: { ...cover, alt: null } }), post("teh", { kind: null, cover: { ...cover, alt: null } }), post("milo")] } },
    )
    const known = new Set([...pages.map(({ rendered }) => rendered.address), "/favicon.svg", "/a.png"])
    expect(siteWarnings(pages, known).map(formatProblem)).toEqual([
      "site/pages/about.html:1:1  This page has no description.",
      "site/pages/about.html:1:1  This page has 2 <h1>. Search engines expect one.",
      'site/pages/archive.html:1:1  2 pages have the title "News": /archive and /news.',
      "site/pages/empty.html:1:1  This page has no title.",
      "site/pages/empty.html:1:1  This page has no <h1>. Search engines expect one.",
      "site/pages/index.html:2:4  There is no page at /abuot.",
      "site/pages/index.html:2:23  This image has no alt text.",
      "site/pages/news/[slug].html:1:1  2 pages have no description: /news/kopi-ō and /news/teh.",
      "site/pages/news/[slug].html:1:88  This image has no alt text.",
    ])
  })
})
