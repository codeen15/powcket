import { describe, expect, test } from "vitest"
import { checkSite } from "../src/site/check.ts"
import { formatProblem } from "../src/site/problems.ts"
import { readSite } from "../src/site/read.ts"
import { blog } from "./fixtures.ts"
import { writeSite } from "./site.ts"

async function check(files: Record<string, string>) {
  const { site, problems: read } = await readSite(await writeSite(files))
  expect(read.map(formatProblem)).toEqual([])
  return checkSite(site, blog)
}
/** The problems of a home page with this body, without file and place. */
async function problemsIn(body: string, others: Record<string, string> = {}) {
  const { problems } = await check({ "pages/index.html": `<pw-page>${body}</pw-page>`, ...others })
  return problems.map((problem) => problem.message)
}
const fine = async (body: string, others: Record<string, string> = {}) => expect(await problemsIn(body, others)).toEqual([])

describe("paths", () => {
  test("that lead somewhere", async () => {
    await fine(`<p>{siteSettings.name} {siteSettings.home.title} {siteSettings.updatedAt | long} {site.name} {site.url}</p>`)
    await fine(`<ul><li pw-each="post in posts">{post.title} {post.kind} {post.rating} {post.day} {post.day | year} {post.author.name} {post.id}
      <img src="{post.cover}"> <a href="{post.cover}">{post.cover.name}</a> {post.cover.alt} <div>{post.text}</div></li></ul>`)
  })

  test("a field that doesn't exist", async () => {
    expect(await problemsIn(`<p pw-each="post in posts">{post.titel}</p>`)).toEqual(['"posts" has no field "titel". Did you mean "title"?'])
    expect(await problemsIn(`<p pw-each="post in posts">{post.zzzz}</p>`)).toEqual(['"posts" has no field "zzzz".'])
    expect(await problemsIn(`<p>{pots.title}</p>`)).toEqual(['Nothing here is called "pots". Did you mean "posts"?'])
    expect(await problemsIn(`<p>{siteSettings.home.titel}</p>`)).toEqual(['"pages" has no field "titel". Did you mean "title"?'])
  })

  test("a collection is a list", async () => {
    expect(await problemsIn(`<p>{posts.title}</p>`)).toEqual(['"posts" is a collection. Use pw-each="post in posts" to show its entries.'])
  })

  test("values that can't be text", async () => {
    const each = (inner: string) => `<div pw-each="post in posts">${inner}</div>`
    expect(await problemsIn(each(`<p>{post.cover}</p>`))).toEqual(["{post.cover} is a file. Use it in src or href."])
    expect(await problemsIn(each(`<p>{post.featured}</p>`))).toEqual(["{post.featured} is yes or no. Use it in pw-if."])
    expect(await problemsIn(each(`<p>{post.tags}</p>`))).toEqual(['{post.tags} is a list. Use pw-each="item in post.tags".'])
    expect(await problemsIn(each(`<p>{post.author}</p>`))).toEqual(["{post.author} is an entry of \"authors\". Show one of its fields, such as {post.author.name}."])
    expect(await problemsIn(each(`<p>{post.extra}</p>`))).toEqual(["{post.extra} is JSON. Use it in a script with pw-json."])
    expect(await problemsIn(each(`<p>{post.tags.name}</p>`))).toEqual(['{post.tags} is a list. Use pw-each="item in post.tags".'])
    expect(await problemsIn(each(`<p>{post.title.x}</p>`))).toEqual(['"title" is text, so it has nothing called "x".'])
  })

  test("formatted text needs a place of its own", async () => {
    const each = (inner: string) => `<div pw-each="post in posts">${inner}</div>`
    expect(await problemsIn(each(`<p>{post.text}</p>`))).toEqual(["{post.text} is formatted text, which can't be inside <p>. Use a <div>."])
    expect(await problemsIn(each(`<h2><span>{post.text}</span></h2>`))).toEqual(["{post.text} is formatted text, which can't be inside <span>. Use a <div>."])
    expect(await problemsIn(each(`<div title="{post.text}"></div>`))).toEqual(["{post.text} is formatted text, which can't be in an attribute."])
    await fine(each(`<section><div>{post.text}</div></section>`))
  })

  test("formats are for dates", async () => {
    expect(await problemsIn(`<p pw-each="post in posts">{post.title | long}</p>`)).toEqual(['A format only works on a date, and "title" is text.'])
  })

  test("places where content can't go", async () => {
    const each = (inner: string) => `<div pw-each="post in posts">${inner}</div>`
    expect(await problemsIn(each(`<a onclick="go('{post.slug}')">x</a>`))).toEqual(["Content can't be used in onclick. Use pw-json in a script."])
    expect(await problemsIn(each(`<iframe srcdoc="{post.title}"></iframe>`))).toEqual(["Content can't be used in srcdoc. Use pw-json in a script."])
    expect(await problemsIn(each(`<a href=" JavaScript:go('{post.slug}')">x</a>`))).toEqual(["Content can't be used in a javascript: address. Use pw-json in a script."])
    expect(await problemsIn(each(`<a href="javascript:history.back()">x</a>`))).toEqual([])
    expect(await problemsIn(each(`<svg><a xlink:href="javascript:go('{post.slug}')">x</a></svg>`))).toEqual(["Content can't be used in a javascript: address. Use pw-json in a script."])
    expect(await problemsIn(each(`<a href="/x/{post.cover}">x</a>`))).toEqual(["{post.cover} is a file, so it has to be the whole address."])
    await fine(each(`<a onclick="go()" href="/news/{post.slug}" style="color: {post.kind}">{post.title}</a><script>var a = "{post.title}"</script>`))
  })

  test("a brace that starts nothing", async () => {
    expect(await problemsIn(`<p>a { b</p>`)).toEqual(['"{" starts a path, such as {news.title}. Write \\{ for a brace.'])
  })

  test("site means the singleton when there is one called site", async () => {
    const schema = { ...blog, entities: new Map(blog.entities) }
    schema.entities.set("site", { ...blog.entities.get("siteSettings")!, name: "site" })
    const { site } = await readSite(await writeSite({ "pages/index.html": `<pw-page><p>{site.home.title}</p></pw-page>` }))
    expect(checkSite(site, schema).problems).toEqual([])
    expect(checkSite(site, schema).plan.singletons.get("site")).toEqual({ home: true })
  })
})

describe("lists and conditions", () => {
  test("lists of a collection, a relation and blocks", async () => {
    await fine(`<ul pw-each="post in posts" pw-where='{ "kind": "news" }' pw-sort="-publishedAt, title" pw-limit="3" pw-offset="1">
      <li pw-each="tag in post.tags">{tag.name}</li></ul>
      <div pw-each="block in siteSettings.home.body">{block.type} {block.id} {block.heading} {block.text} {block.by.name}<img src="{block.image}"></div>`)
  })

  test("a list's query", async () => {
    const { plan } = await check({
      "pages/index.html": `<pw-page><ul pw-each="post in posts" pw-where='{ "author": "{siteSettings.home.id}", "kind": "news" }' pw-sort="-day, title" pw-limit="3"><li>{post.cover.url}</li></ul></pw-page>`,
    })
    const ul = plan.pages[0]!.body[0]
    expect(ul).toMatchObject({
      kind: "each",
      name: "post",
      list: {
        collection: "posts",
        where: { author: [{ names: ["siteSettings", "home", "id"] }], kind: ["news"] },
        orderBy: { day: "desc", title: "asc" },
        limit: 3,
        offset: 0,
        include: { cover: true },
      },
    })
  })

  test("mistakes in lists", async () => {
    expect(await problemsIn(`<p pw-each="post in postz">x</p>`)).toEqual(['There is no collection "postz", and nothing here is called that. Did you mean "posts"?'])
    expect(await problemsIn(`<p pw-each="post of posts">x</p>`)).toEqual(['pw-each looks like "post in posts".'])
    expect(await problemsIn(`<p pw-each="siteSettings in posts">x</p>`)).toEqual(['"siteSettings" is already a name here. Choose another.'])
    expect(await problemsIn(`<p pw-each="post in posts"><b pw-each="post in posts">x</b></p>`)).toEqual(['"post" is already a name here. Choose another.'])
    expect(await problemsIn(`<p pw-each="x in siteSettings.name">x</p>`)).toEqual(['"name" is text. pw-each needs a collection, blocks, or a relation with many.'])
    expect(await problemsIn(`<p pw-each="post in posts" pw-where='{ kind: 1 }'>x</p>`)).toEqual([expect.stringMatching(/^pw-where isn't valid JSON: /)])
    expect(await problemsIn(`<p pw-each="post in posts" pw-where='{ "colour": "red" }'>x</p>`)).toEqual(['In pw-where, "colour" there is no field named "colour".'])
    expect(await problemsIn(`<p pw-each="post in posts" pw-sort="-text">x</p>`)).toEqual(['In pw-sort, "text" can\'t be sorted by.'])
    expect(await problemsIn(`<p pw-each="post in posts" pw-limit="0">x</p>`)).toEqual(["pw-limit must be a whole number, 1 or more."])
    expect(await problemsIn(`<p pw-each="post in posts" pw-offset="-1">x</p>`)).toEqual(["pw-offset must be a whole number, 0 or more."])
    expect(await problemsIn(`<p pw-each="post in posts"><b pw-each="tag in post.tags" pw-limit="2">x</b></p>`)).toEqual([
      "pw-limit only works on a list of a collection.",
    ])
    expect(await problemsIn(`<p pw-where='{}'>x</p>`)).toEqual(["pw-where only works next to pw-each."])
    expect(await problemsIn(`<p pw-eachh="post in posts">x</p>`)).toEqual(['There is no pw-eachh. Did you mean "pw-each"?'])
  })

  test("conditions", async () => {
    await fine(`<div pw-each="post in posts"><img pw-if="post.cover" src="{post.cover}"><b pw-if="post.kind == news" pw-unless="post.featured">x</b>
      <i pw-if="post.rating == 3">x</i><i pw-if="post.featured == true">x</i><i pw-unless="post.tags">x</i></div>`)
    expect(await problemsIn(`<b pw-each="post in posts" pw-if="post.kind == nwes">x</b>`)).toEqual(['"nwes" isn\'t one of the choices for "kind": news, guide.'])
    expect(await problemsIn(`<b pw-each="post in posts" pw-if="post.rating == many">x</b>`)).toEqual(['"rating" is a number, and "many" isn\'t one.'])
    expect(await problemsIn(`<b pw-each="post in posts" pw-if="post.featured == yes">x</b>`)).toEqual(['"featured" is yes or no, so compare it with true or false.'])
    expect(await problemsIn(`<b pw-if="post.title">x</b>`)).toEqual(['Nothing here is called "post". Did you mean "posts"?'])
    expect(await problemsIn(`<b pw-if="{siteSettings.name}">x</b>`)).toEqual(['pw-if takes a path without braces, such as pw-if="post.cover".'])
  })

  test("a condition next to a list is asked for each entry", async () => {
    const { plan } = await check({ "pages/index.html": `<pw-page><b pw-each="post in posts" pw-if="post.cover">x</b></pw-page>` })
    expect(plan.pages[0]!.body[0]).toMatchObject({ kind: "each", body: [{ kind: "if", tests: [{ names: ["post", "cover"], not: false }] }] })
  })
})

describe("components", () => {
  const card = `<pw-component post="posts" featured="boolean" heading="text"><a class="card" href="/news/{post.slug}"><h3>{heading}</h3><img src="{post.cover}"><pw-slot></pw-slot></a></pw-component>`

  test("used with what they take", async () => {
    await fine(`<news-card pw-each="post in posts" post="{post}" featured heading="News: {post.title}" class="wide">More</news-card>`, { "components/news-card.html": card })
  })

  test("a component that doesn't exist", async () => {
    expect(await problemsIn(`<news-crad></news-crad>`, { "components/news-card.html": card })).toEqual(["There is no component <news-crad>. Did you mean <news-card>?"])
  })

  test("what is passed has to fit", async () => {
    const files = { "components/news-card.html": card }
    expect(await problemsIn(`<news-card colour="red"></news-card>`, files)).toEqual(['<news-card> doesn\'t take "colour". It takes post, featured and heading.'])
    expect(await problemsIn(`<news-card post="{siteSettings}"></news-card>`, files)).toEqual(['<news-card> takes an entry of "posts" as post, and {siteSettings} is an entry of "siteSettings".'])
    expect(await problemsIn(`<news-card post="posts"></news-card>`, files)).toEqual(['<news-card> takes an entry of "posts" as post. Pass it as post="{post}".'])
    expect(await problemsIn(`<news-card heading="{siteSettings.home}"></news-card>`, files)).toEqual(['<news-card> takes text as heading, and {siteSettings.home} is an entry of "pages".'])
  })

  test("what a component takes", async () => {
    const mistakes = async (attributes: string) =>
      (await check({ "pages/index.html": "<pw-page></pw-page>", "components/a-b.html": `<pw-component ${attributes}><p></p></pw-component>` })).problems.map((p) => p.message)
    expect(await mistakes(`heroImage="media"`)).toEqual(['"heroImage" has to be lowercase, because HTML doesn\'t keep capitals in attributes.'])
    expect(await mistakes(`a="poster"`)).toEqual(['"poster" isn\'t a collection or a type. Use the name of a collection, or text, number, boolean, date, media or richtext. Did you mean "posts"?'])
    expect(await mistakes(`class="text"`)).toEqual(['"class" is added to the outer element by itself. Choose another name.'])
  })

  test("a capital where it is used", async () => {
    expect(await problemsIn(`<news-card heaDing="x"></news-card>`, { "components/news-card.html": card })).toEqual([
      '"heaDing" has to be lowercase, because HTML doesn\'t keep capitals in attributes.',
    ])
  })

  test("a component that uses itself", async () => {
    const problems = (
      await check({
        "pages/index.html": "<pw-page></pw-page>",
        "components/news-card.html": "<pw-component><tag-list></tag-list></pw-component>",
        "components/tag-list.html": "<pw-component><news-card></news-card></pw-component>",
      })
    ).problems.map(formatProblem)
    expect(problems).toEqual(["site/components/news-card.html:1:1  <news-card> uses itself: news-card → tag-list → news-card."])
  })

  test("a class needs one outer element", async () => {
    const two = { "components/two-parts.html": "<pw-component><p>a</p><p>b</p></pw-component>" }
    expect(await problemsIn(`<two-parts class="x"></two-parts>`, two)).toEqual(["<two-parts> has more than one outer element, so a class can't be added to it."])
  })

  test("a block element from a component inside a paragraph", async () => {
    expect(await problemsIn(`<p><box-x></box-x></p>`, { "components/box-x.html": "<pw-component><div>a</div></pw-component>" })).toEqual([
      "<box-x> starts with <div>, which can't be inside <p>: HTML ends the paragraph before it.",
    ])
  })

  test("blocks", async () => {
    const hero = { "components/blocks/hero.html": "<pw-component><h1>{block.heading}</h1><img src=\"{block.image}\"></pw-component>" }
    const quote = { "components/blocks/quote.html": "<pw-component><q>{block.text}</q> {block.by.name}</pw-component>" }
    await fine(`<pw-blocks of="siteSettings.home.body"></pw-blocks>`, { ...hero, ...quote })
    expect(await problemsIn(`<pw-blocks of="siteSettings.home.body"></pw-blocks>`, hero)).toEqual([
      'There is no site/components/blocks/quote.html, and "body" can have a quote.',
    ])
    expect(await problemsIn(`<pw-blocks of="siteSettings.name"></pw-blocks>`)).toEqual(['pw-blocks needs a blocks field, and "name" is text.'])
    expect(
      (await check({ "pages/index.html": "<pw-page></pw-page>", "components/blocks/hero.html": "<pw-component>{block.titel}</pw-component>" })).problems.map((p) => p.message),
    ).toEqual(['No block in "hero" has a field "titel".'])
  })
})

describe("pages and layouts", () => {
  test("a page per entry", async () => {
    const { plan, problems } = await check({
      "pages/news/[slug].html": `<pw-page each="post in posts" pw-where='{ "kind": "news" }' title="{post.title}" description="{post.title}" image="{post.cover}" date="{post.day}" type="article" redirect-from="/old/{post.slug}"><h1>{post.author.name}</h1></pw-page>`,
    })
    expect(problems).toEqual([])
    expect(plan.pages[0]).toMatchObject({
      address: "/news/[slug]",
      type: "article",
      noindex: false,
      each: { name: "post", field: "slug", query: { collection: "posts", where: { kind: ["news"] }, include: { cover: true, author: true } } },
    })
  })

  test("mistakes on a page", async () => {
    const page = async (file: string, attributes: string, others: Record<string, string> = {}) =>
      (await check({ [`pages/${file}`]: `<pw-page ${attributes}></pw-page>`, ...others })).problems.map((p) => p.message)
    expect(await page("[slug].html", "")).toEqual(['A page named [slug].html needs each, such as each="post in posts".'])
    expect(await page("index.html", `each="post in posts"`)).toEqual(["each is for a page per entry, which is named after a field, such as [slug].html."])
    expect(await page("[title].html", `each="post in posts"`)).toEqual(["Only a slug field or id can be in an address."])
    expect(await page("[id].html", `each="post in posts"`)).toEqual([])
    expect(await page("[slug].html", `each="tag in tags"`)).toEqual(['"tags" has no field "slug".'])
    expect(await page("index.html", `layout="mian"`, { "layouts/main.html": "<pw-slot></pw-slot>" })).toEqual(['There is no layout "mian". Did you mean "main"?'])
    expect(await page("index.html", `type="blog"`)).toEqual(['type is "website" or "article".'])
    expect(await page("index.html", `colour="red"`)).toEqual(['<pw-page> has no "colour".'])
    expect(await page("index.html", `title="{siteSettings.home}"`)).toEqual(["{siteSettings.home} is an entry of \"pages\". Show one of its fields, such as {siteSettings.home.title}."])
    expect(await page("index.html", `date="{siteSettings.name}"`)).toEqual(['date needs a date, and {siteSettings.name} is text.'])
  })

  test("layouts", async () => {
    const { plan, problems } = await check({
      "pages/index.html": `<pw-page><pw-head><meta name="a" content="b"></pw-head><main></main></pw-page>`,
      "pages/plain.html": `<pw-page layout="none"></pw-page>`,
      "layouts/main.html": `<pw-head><link rel="stylesheet" href="https://cdn.example.com/a.css"></pw-head><header>{siteSettings.name}</header><pw-slot></pw-slot>`,
    })
    expect(problems).toEqual([])
    expect(plan.pages.map((page) => [page.address, page.layout?.length ?? 0, page.head.length])).toEqual([
      ["/", 2, 2],
      ["/plain", 0, 0],
    ])
  })

  test("mistakes in layouts and heads", async () => {
    expect((await check({ "pages/index.html": "<pw-page></pw-page>", "layouts/main.html": "<header></header>" })).problems.map(formatProblem)).toEqual([
      "site/layouts/main.html:1:1  A layout needs <pw-slot></pw-slot> where the page goes.",
    ])
    expect(await problemsIn(`<pw-head><title>x</title></pw-head>`)).toEqual(["Use title on <pw-page>."])
    expect(await problemsIn(`<main><pw-head></pw-head></main>`)).toEqual(["<pw-head> goes at the top of a page, layout or component."])
    expect(await problemsIn(`<pw-thing></pw-thing>`)).toEqual(["There is no <pw-thing>."])
  })

  test("scripts", async () => {
    const { plan, problems } = await check({
      "pages/index.html": `<pw-page><script type="application/json" id="posts" pw-json="posts" pw-limit="5"></script>
        <script type="application/ld+json">{ "@type": "Organization", "name": "{siteSettings.name}", "x": [1, true] }</script>
        <script src="https://cdn.example.com/a.js" integrity="sha384-x" crossorigin="anonymous"></script></pw-page>`,
    })
    expect(problems).toEqual([])
    const scripts = plan.pages[0]!.body.filter((template) => template.kind === "script")
    expect(scripts.map((script) => script.body)).toEqual([
      { json: expect.objectContaining({ collection: "posts", limit: 5 }) },
      { linkedData: { "@type": ["Organization"], name: [{ names: ["siteSettings", "name"], format: undefined, source: "{siteSettings.name}", kind: "text" }], x: [1, true] } },
      "",
    ])
    expect(await problemsIn(`<script type="application/ld+json">{ x</script>`)).toEqual([expect.stringMatching(/^This isn't valid JSON: /)])
  })
})

describe("what has to be included", () => {
  const files = {
    "components/news-card.html": `<pw-component post="posts"><img src="{post.cover}"><p>{post.author.company.name}</p></pw-component>`,
    "components/news-list.html": `<pw-component><div pw-each="post in posts"><news-card post="{post}"></news-card></div></pw-component>`,
  }

  test("is found through components", async () => {
    const { plan, problems } = await check({ ...files, "pages/index.html": "<pw-page><news-list></news-list></pw-page>" })
    expect(problems).toEqual([])
    const list = plan.components.get("news-list")!.body[0]
    expect(list).toMatchObject({ kind: "each", list: { include: { cover: true, author: { include: { company: true } } } } })
  })

  test("in singletons and blocks", async () => {
    const { plan } = await check({
      "pages/index.html": `<pw-page><p>{siteSettings.home.title}</p><pw-blocks of="siteSettings.home.body"></pw-blocks></pw-page>`,
      "components/blocks/hero.html": "<pw-component>{block.heading}</pw-component>",
      "components/blocks/quote.html": "<pw-component>{block.by.name}</pw-component>",
    })
    expect(plan.singletons.get("siteSettings")).toEqual({ home: { include: { body: true } } })
  })

  test("up to 3 links", async () => {
    const deep = `<p pw-each="post in posts"><b pw-each="fav in post.author.favourites">{fav.author.company.name}</b></p>`
    expect(await problemsIn(deep)).toEqual(["This goes through 4 links, and powcket follows 3."])
    await fine(`<p pw-each="post in posts">{post.author.company.name}</p>`)
  })

  test("one link inside blocks", async () => {
    expect(
      await problemsIn(`<p pw-each="block in siteSettings.home.body">{block.by.company.name}</p>`),
    ).toEqual(["Inside blocks, powcket follows one link, and this goes through 2."])
  })
})

test("places of problems", async () => {
  const { problems } = await check({ "pages/index.html": `<pw-page>\n  <p pw-each="post in posts">\n    {post.titel}</p></pw-page>` })
  expect(problems.map(formatProblem)).toEqual(['site/pages/index.html:3:5  "posts" has no field "titel". Did you mean "title"?'])
})
