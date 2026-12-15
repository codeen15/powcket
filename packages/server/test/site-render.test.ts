import { describe, expect, test } from "vitest"
import { createReader, type Source, type SourceQuery } from "../src/site/content.ts"
import { addressesOf, renderPage } from "../src/site/render.ts"
import { formatProblem } from "../src/site/problems.ts"
import { ApiError } from "../src/errors.ts"
import { checkSite } from "../src/site/check.ts"
import { readSite } from "../src/site/read.ts"
import { blog } from "./fixtures.ts"
import { fakeSource, writeSite, type Content } from "./site.ts"

const cover = { id: "f1", url: "https://files.example.com/files/f1/bike.png", name: "bike.png", type: "image/png", size: 3, width: 640, height: 480, alt: "A bike" }
const post = (n: number, more: Record<string, unknown> = {}) => ({
  id: `p${n}`,
  title: `Post ${n}`,
  slug: `post-${n}`,
  kind: "news",
  rating: n,
  featured: false,
  day: "2026-12-15T17:00:00.000Z",
  text: null,
  extra: null,
  cover: null,
  author: null,
  tags: [],
  createdAt: "2026-12-01T00:00:00.000Z",
  updatedAt: "2026-12-02T00:00:00.000Z",
  publishedAt: "2026-12-03T00:00:00.000Z",
  ...more,
})
const richText = { type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: "Hello <world>" }] }] }

/** Reads, checks and draws the website's first page, or the page at `address`. */
async function render(files: Record<string, string>, content: Content = {}, address?: string) {
  const { site, problems: read } = await readSite(await writeSite({ "site.json": JSON.stringify({ name: "Test", url: "https://www.example.com", timezone: "Asia/Kuala_Lumpur" }), ...files }))
  const { plan, problems } = checkSite(site, blog)
  expect([...read, ...problems].map(formatProblem)).toEqual([])
  const reader = createReader(fakeSource(content))
  for (const page of plan.pages) {
    const { pages } = await addressesOf(page, reader)
    const at = address ? pages.find((one) => one.address === address) : pages[0]
    if (at) return renderPage(plan, page, at, reader)
  }
  throw new Error(`No page at ${address}`)
}
const body = async (html: string, content: Content = {}, others: Record<string, string> = {}) =>
  (await render({ "pages/index.html": `<pw-page>${html}</pw-page>`, ...others }, content)).body
const posts = (...entries: Record<string, unknown>[]): Content => ({ collections: { posts: entries } })

describe("what a path gives", () => {
  test("text, numbers and dates", async () => {
    const html = await body(`<p pw-each="post in posts">{post.title} {post.kind} {post.rating} {post.day} {post.day | year} <time datetime="{post.day | iso}"></time></p>`, posts(post(1)))
    expect(html).toBe(`<p>Post 1 news 1 Dec 16, 2026 2026 <time datetime="2026-12-15T17:00:00.000Z"></time></p>`)
  })

  test("formatted text", async () => {
    expect(await body(`<div pw-each="post in posts">{post.text}</div>`, posts(post(1, { text: richText })))).toBe("<div><p>Hello &lt;world&gt;</p></div>")
  })

  test("a relation and a singleton", async () => {
    const content = { ...posts(post(1, { author: { id: "a1", name: "Aisyah Rahman", company: null } })), singletons: { siteSettings: { id: "singleton", name: "Kopi & Co" } } }
    expect(await body(`<p pw-each="post in posts">{post.author.name}, {siteSettings.name}, {site.name}</p>`, content)).toBe("<p>Aisyah Rahman, Kopi &amp; Co, Test</p>")
  })

  test("files", async () => {
    const html = await body(`<div pw-each="post in posts"><img src="{post.cover}"><img alt="" src="{post.cover}" width="10"><a href="{post.cover}">{post.cover.name}</a></div>`, posts(post(1, { cover })))
    expect(html).toBe(
      `<div><img src="${cover.url}" alt="A bike" width="640" height="480"><img alt="" src="${cover.url}" width="10" height="480"><a href="${cover.url}">bike.png</a></div>`,
    )
  })

  test("a file in srcset, as in <picture> for small screens", async () => {
    const html = await body(`<picture pw-each="post in posts"><source media="(max-width: 40rem)" srcset="{post.cover}"><img alt="" src="{post.cover}"></picture>`, posts(post(1, { cover }), post(2)))
    expect(html).toBe(`<picture><source media="(max-width: 40rem)" srcset="${cover.url}"><img alt="" src="${cover.url}" width="640" height="480"></picture><picture><source media="(max-width: 40rem)"></picture>`)
  })

  test("no image at all without a file", async () => {
    expect(await body(`<div pw-each="post in posts"><img class="c" src="{post.cover}"></div>`, posts(post(1)))).toBe("<div></div>")
  })

  test("content is text, wherever it goes", async () => {
    const title = `<b>"Use {name} & 'that'"</b>`
    const html = await body(
      `<p pw-each="post in posts" title="{post.title}">{post.title}<script type="application/json" pw-json="posts"></script><script type="application/ld+json">{ "name": "{post.title}" }</script></p>`,
      posts(post(1, { title })),
    )
    expect(html).toContain(`<p title="&lt;b&gt;&quot;Use {name} &amp; &#x27;that&#x27;&quot;&lt;/b&gt;">&lt;b&gt;&quot;Use {name} &amp; &#x27;that&#x27;&quot;&lt;/b&gt;`)
    expect(html).not.toContain("<b>")
    const json = [...html.matchAll(/<script[^>]*>(.*?)<\/script>/g)].map((match) => JSON.parse(match[1]!))
    expect(json[0][0].title).toBe(title)
    expect(json[1]).toEqual({ name: title })
  })

  test("JSON can't end its script", async () => {
    const title = "</script><script>alert(1)</script><!--"
    const html = await body(`<script type="application/json" pw-json="posts"></script>`, posts(post(1, { title, cover })))
    expect(html.match(/<\/script>/g)).toHaveLength(1)
    const [entry] = JSON.parse(/<script[^>]*>(.*)<\/script>/.exec(html)![1]!)
    expect(entry).toMatchObject({ title, cover })
  })

  test("linked data keeps the type of a path alone, and leaves out what is empty", async () => {
    const html = await body(
      `<div pw-each="post in posts"><script type="application/ld+json">{ "date": "{post.day}", "rating": "{post.rating}", "kind": "{post.kind}", "name": "By {post.title}!", "image": "{post.cover}", "tags": ["{post.kind}", "a"] }</script></div>`,
      posts(post(2, { kind: null, cover })),
    )
    expect(JSON.parse(/<script[^>]*>(.*)<\/script>/.exec(html)![1]!)).toEqual({ date: "2026-12-15T17:00:00.000Z", rating: 2, name: "By Post 2!", image: cover.url, tags: ["a"] })
  })

  test("nothing published anywhere", async () => {
    const result = await render({
      "pages/index.html": `<pw-page title="{siteSettings.name}"><h1>{siteSettings.name}</h1><p>{siteSettings.home.title}</p><a href="/x/{siteSettings.home.title}" title="{siteSettings.name}">a</a>
        <ul><li pw-each="post in posts">{post.title}</li></ul><pw-blocks of="siteSettings.home.body"></pw-blocks></pw-page>`,
      "components/blocks/hero.html": "<pw-component>{block.heading}</pw-component>",
      "components/blocks/quote.html": "<pw-component>{block.text}</pw-component>",
    })
    for (const text of [result.body, result.head, result.title]) expect(text).not.toMatch(/null|undefined|\[object Object\]/)
    expect(result.body).toContain(`<a href="/x/">a</a>`)
  })

  test("an attribute that only holds an empty value is left out", async () => {
    expect(await body(`<a pw-each="post in posts" title="{post.kind}" data-x="x{post.kind}" download>a</a>`, posts(post(1, { kind: null })))).toBe(`<a data-x="x" download>a</a>`)
  })
})

describe("addresses", () => {
  test("from content are encoded where they are part of one", async () => {
    expect(await body(`<a pw-each="post in posts" href="/news/{post.slug}?q={post.title}">a</a>`, posts(post(1, { slug: "kopi-ō", title: "a b&c" })))).toBe(
      `<a href="/news/kopi-%C5%8D?q=a%20b%26c">a</a>`,
    )
  })

  test("only some addresses can be linked to", async () => {
    const result = await render({ "pages/index.html": `<pw-page><a pw-each="post in posts" href="{post.title}">a</a></pw-page>` }, posts(post(1, { title: "javascript:alert(1)" }), post(2, { title: "https://example.com/a" })))
    expect(result.body).toBe(`<a>a</a><a href="https://example.com/a">a</a>`)
    expect(result.warnings.map(formatProblem)).toEqual(['site/pages/index.html:1:37  {post.title} is "javascript:alert(1)", which can\'t be linked to.'])
  })

  test("an SVG link with a prefix is an address too", async () => {
    const links = posts(post(1, { title: "javascript:alert(1)" }), post(2, { title: "https://example.com/a" }))
    const result = await render({ "pages/index.html": `<pw-page><svg><a pw-each="post in posts" xlink:href="{post.title}">a</a></svg></pw-page>` }, links)
    expect(result.body).toBe(`<svg><a>a</a><a xlink:href="https://example.com/a">a</a></svg>`)
    expect(result.warnings.map(formatProblem)).toEqual(['site/pages/index.html:1:42  {post.title} is "javascript:alert(1)", which can\'t be linked to.'])
  })

  test("an SVG animation that sets a link takes only addresses", async () => {
    const links = posts(post(1, { title: "javascript:alert(1)" }), post(2, { title: "/about" }))
    const html = await body(`<svg pw-each="post in posts"><a><set attributeName="href" to="{post.title}"/><animate attributeName="xlink:href" values="{post.title}"/></a></svg>`, links)
    expect(html).toBe(
      `<svg><a><set attributeName="href"></set><animate attributeName="xlink:href"></animate></a></svg>` +
        `<svg><a><set attributeName="href" to="/about"></set><animate attributeName="xlink:href" values="/about"></animate></a></svg>`,
    )
  })

  test("an SVG animation of anything else takes content as text", async () => {
    expect(await body(`<svg pw-each="post in posts"><circle><animate attributeName="r" to="{post.rating}"/></circle></svg>`, posts(post(5)))).toBe(
      `<svg><circle><animate attributeName="r" to="5"></animate></circle></svg>`,
    )
  })

  test("links to this website are noted", async () => {
    const result = await render({ "pages/index.html": `<pw-page><a href="/about">a</a><a href="https://x.example">b</a><img src="/logo.svg"></pw-page>` })
    expect(result.links.map((link) => link.address)).toEqual(["/about", "/logo.svg"])
  })

  test("one page per entry", async () => {
    const files = { "pages/news/[slug].html": `<pw-page each="post in posts"><h1>{post.title}</h1></pw-page>` }
    const { site } = await readSite(await writeSite(files))
    const { plan } = checkSite(site, blog)
    const reader = createReader(fakeSource(posts(post(1), post(2, { slug: null }), post(3, { slug: "ไทย" }))))
    const { pages, missing } = await addressesOf(plan.pages[0]!, reader)
    expect(pages.map((page) => page.address)).toEqual(["/news/post-1", "/news/ไทย"])
    expect(missing).toBe(1)
    expect((await renderPage(plan, plan.pages[0]!, pages[1]!, reader)).body).toBe("<h1>Post 3</h1>")
  })
})

describe("lists and conditions", () => {
  test("a list with its query", async () => {
    const asked: { collection: string; query: SourceQuery }[] = []
    const { site } = await readSite(await writeSite({ "pages/index.html": `<pw-page><b pw-each="post in posts" pw-where='{ "kind": "news", "rating": "{siteSettings.name}" }' pw-sort="-day" pw-limit="2" pw-offset="1">{post.title}</b></pw-page>` }))
    const { plan } = checkSite(site, blog)
    const reader = createReader(fakeSource({ collections: { posts: [] }, singletons: { siteSettings: { name: "x" } } }, asked))
    await renderPage(plan, plan.pages[0]!, { address: "/", entry: undefined }, reader)
    expect(asked).toEqual([{ collection: "posts", query: { where: { kind: "news", rating: "x" }, orderBy: { day: "desc" }, include: {}, limit: 2, offset: 1 } }])
  })

  test("lists in relations and blocks", async () => {
    const tags = [{ id: "t1", name: "Coffee" }, { id: "t2", name: "Tea" }]
    expect(await body(`<ul pw-each="post in posts"><li pw-each="tag in post.tags">{tag.name}</li></ul>`, posts(post(1, { tags })))).toBe("<ul><li>Coffee</li><li>Tea</li></ul>")
    const home = { id: "h", title: "Home", body: [{ id: "b1", type: "hero", heading: "Hi", image: null }, { id: "b2", type: "quote", text: "So", by: null, related: [] }] }
    expect(await body(`<p pw-each="block in siteSettings.home.body">{block.type}:{block.heading}{block.text}</p>`, { singletons: { siteSettings: { name: "x", home } } })).toBe(
      "<p>hero:Hi</p><p>quote:So</p>",
    )
  })

  test("conditions", async () => {
    const html = await body(
      `<div pw-each="post in posts"><i pw-if="post.cover">cover</i><i pw-unless="post.cover">none</i><i pw-if="post.kind == guide">guide</i><i pw-if="post.rating == 2">two</i><i pw-if="post.featured">featured</i><i pw-if="post.featured == false">plain</i><i pw-if="post.tags">tags</i><i pw-if="post.text">text</i>|</div>`,
      posts(post(1, { kind: "guide", cover, text: { type: "doc", content: [] } }), post(2, { featured: true, tags: [{ id: "t" }] })),
    )
    expect(html).toBe("<div><i>cover</i><i>guide</i><i>plain</i>|</div><div><i>none</i><i>two</i><i>featured</i><i>tags</i>|</div>")
  })

  test("a number 0 is a value", async () => {
    expect(await body(`<p pw-each="post in posts"><i pw-if="post.rating">{post.rating}</i></p>`, posts(post(0)))).toBe("<p><i>0</i></p>")
  })
})

describe("components and layouts", () => {
  const card = `<pw-component post="posts" heading="text" featured="boolean">\n  <a class="card" href="/news/{post.slug}"><h3>{heading}</h3><i pw-if="featured">!</i><pw-slot>No more</pw-slot></a>\n</pw-component>`

  test("a component with what it takes, a class and a slot", async () => {
    const html = await body(`<news-card pw-each="post in posts" post="{post}" heading="News: {post.title}" featured class="wide {post.kind}">More</news-card><news-card heading="x"></news-card>`, posts(post(1)), {
      "components/news-card.html": card,
    })
    expect(html).toBe(`\n  <a class="card wide news" href="/news/post-1"><h3>News: Post 1</h3><i>!</i>More</a>\n\n  <a class="card" href="/news/"><h3>x</h3>No more</a>\n`)
  })

  test("a class on an element without one", async () => {
    expect(await body(`<x-y class="b"></x-y>`, {}, { "components/x-y.html": "<pw-component><p>a</p></pw-component>" })).toBe(`<p class="b">a</p>`)
  })

  test("blocks with their components", async () => {
    const home = { id: "h", title: "Home", body: [{ id: "b1", type: "hero", heading: "Hi <there>", image: cover }, { id: "b2", type: "quote", text: "So", by: { id: "a", name: "Ann" }, related: [] }, { id: "b3", type: "gone" }] }
    const html = await body(`<pw-blocks of="siteSettings.home.body"></pw-blocks>`, { singletons: { siteSettings: { name: "x", home } } }, {
      "components/blocks/hero.html": `<pw-component><h1>{block.heading}</h1><img src="{block.image}"></pw-component>`,
      "components/blocks/quote.html": `<pw-component><q>{block.text}</q> {block.by.name}</pw-component>`,
    })
    expect(html).toBe(`<h1>Hi &lt;there&gt;</h1><img src="${cover.url}" alt="A bike" width="640" height="480"><q>So</q> Ann`)
  })

  test("a layout around the page", async () => {
    const result = await render({ "pages/index.html": `<pw-page><main>Page</main></pw-page>`, "layouts/main.html": `<header>{siteSettings.name}</header><pw-slot></pw-slot><footer></footer>` }, { singletons: { siteSettings: { name: "Kopi" } } })
    expect(result.body).toBe("<header>Kopi</header><main>Page</main><footer></footer>")
  })

  test("scripts and head from a component are there once", async () => {
    const files = {
      "pages/index.html": `<pw-page><pw-head><meta name="a" content="1"></pw-head><x-y></x-y><x-y></x-y><script src="/scripts/x.js"></script><script type="application/json" pw-json="siteSettings"></script><script type="application/json" pw-json="siteSettings"></script></pw-page>`,
      "components/x-y.html": `<pw-component><pw-head><link rel="stylesheet" href="https://cdn.example.com/x.css"></pw-head><b>x</b><script src="/scripts/x.js"></script></pw-component>`,
      "layouts/main.html": `<pw-head><meta name="b" content="2"></pw-head><pw-slot></pw-slot>`,
    }
    const result = await render(files, { singletons: { siteSettings: { name: "S" } } })
    expect(result.body.match(/scripts\/x\.js/g)).toHaveLength(1)
    expect(result.body.match(/pw-json|"name":"S"/g)).toHaveLength(2)
    expect(result.head).toBe(`<meta name="b" content="2"><meta name="a" content="1"><link rel="stylesheet" href="https://cdn.example.com/x.css">`)
  })

  test("raw text and SVG stay as they were", async () => {
    const html = await body(`<style>a > b { color: red }</style><svg viewBox="0 0 1 1"><path d="M0"/></svg><br><input disabled><template><b>x</b></template><noscript><img src="/a.png"></noscript>`)
    expect(html).toBe(`<style>a > b { color: red }</style><svg viewBox="0 0 1 1"><path d="M0"></path></svg><br><input disabled><template><b>x</b></template><noscript><img src="/a.png"></noscript>`)
  })
})

describe("what the page says about itself", () => {
  test("title, description, image, date and old address", async () => {
    const result = await render(
      { "pages/news/[slug].html": `<pw-page each="post in posts" title="{post.title} | {site.name}" description="By {post.author.name}" image="{post.cover}" date="{post.day}" redirect-from="/old/{post.slug}"><h1>a</h1><h1>b</h1></pw-page>` },
      posts(post(1, { cover, author: { id: "a", name: "Ann & Bo" } })),
    )
    expect(result).toMatchObject({ address: "/news/post-1", title: "Post 1 | Test", description: "By Ann & Bo", image: cover, date: "2026-12-15T17:00:00.000Z", redirectFrom: "/old/post-1", headings: 1 + 1 })
    expect(result.files.get(cover.url)).toEqual(cover)
  })

  test("an image from public", async () => {
    expect((await render({ "pages/index.html": `<pw-page image="share.png"></pw-page>` })).image).toBe("share.png")
  })
})

describe("reading lists", () => {
  test("in pages of 500, each list once", async () => {
    const asked: { collection: string; query: SourceQuery }[] = []
    const many = Array.from({ length: 1200 }, (_, n) => post(n))
    const reader = createReader(fakeSource(posts(...many), asked))
    const list = { collection: "posts", include: {}, limit: undefined, offset: 0 }
    expect(await reader.list(list)).toHaveLength(1200)
    expect(await reader.list({ ...list })).toHaveLength(1200)
    expect(asked.map(({ query }) => [query.offset, query.limit])).toEqual([[0, 500], [500, 500], [1000, 500]])
    expect(await reader.list({ ...list, limit: 3, offset: 1199 })).toHaveLength(1)
  })

  test("fewer at a time when the server says the answer is too large", async () => {
    const asked: number[] = []
    const all = Array.from({ length: 7 }, (_, n) => post(n))
    const source: Source = {
      async find(_, query) {
        asked.push(query.limit)
        if (query.limit > 2) throw new ApiError("bad_query", "too much", [{ path: "include", message: "would add more than 20000 entries" }])
        return all.slice(query.offset, query.offset + query.limit) as never
      },
      singleton: async () => null,
    }
    const entries = await createReader(source).list({ collection: "posts", include: { author: true }, limit: undefined, offset: 0 })
    expect(entries.map((entry) => entry.id)).toEqual(all.map((entry) => entry.id))
    expect(asked.slice(0, 4)).toEqual([500, 250, 125, 62])
  })
})
