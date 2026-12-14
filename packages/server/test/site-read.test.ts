import { mkdir, writeFile } from "node:fs/promises"
import { dirname, join } from "node:path"
import { describe, expect, test } from "vitest"
import { readSite, siteDirOf } from "../src/site/read.ts"
import { formatProblem, SiteError } from "../src/site/problems.ts"
import { writeSite } from "./site.ts"

const PAGE = "<pw-page></pw-page>"
const read = async (files: Record<string, string | null>) => readSite(await writeSite(files))
const problemsOf = async (files: Record<string, string | null>) => (await read(files)).problems.map(formatProblem)

describe("pages", () => {
  test("their addresses", async () => {
    const { site, problems } = await read({
      "pages/index.html": PAGE,
      "pages/about.html": PAGE,
      "pages/news/index.html": PAGE,
      "pages/news/[slug].html": PAGE,
      "pages/404.html": PAGE,
      "pages/.DS_Store": "x",
    })
    expect(problems).toEqual([])
    expect(site.pages.map(({ file, address, param }) => [file, address, param])).toEqual([
      ["site/pages/404.html", "/404", undefined],
      ["site/pages/about.html", "/about", undefined],
      ["site/pages/index.html", "/", undefined],
      ["site/pages/news/[slug].html", "/news/[slug]", "slug"],
      ["site/pages/news/index.html", "/news", undefined],
    ])
    expect(site.pages[0]!.root.tag).toBe("pw-page")
  })

  test("a page is one <pw-page>", async () => {
    const message = "A page is one <pw-page> with everything inside it."
    expect(await problemsOf({ "pages/a.html": "<main></main>", "pages/b.html": `${PAGE}\n<p>x</p>`, "pages/c.html": `\n  ${PAGE}\n` })).toEqual([
      `site/pages/a.html:1:1  ${message}`,
      `site/pages/b.html:2:1  ${message}`,
    ])
  })

  test("problems in the HTML are passed on", async () => {
    expect(await problemsOf({ "pages/a.html": "<pw-page><a-b/></pw-page>" })).toEqual([
      "site/pages/a.html:1:10  <a-b> needs a closing tag. HTML has no <a-b />.",
    ])
  })

  test("names with brackets", async () => {
    expect(await problemsOf({ "pages/[area]/[slug].html": PAGE, "pages/news-[slug].html": PAGE })).toEqual([
      "site/pages/[area]/[slug].html:1:1  Only the file name can have [ ].",
      "site/pages/news-[slug].html:1:1  Only a whole file name can be in [ ], such as [slug].html.",
    ])
  })

  test("two pages at one address", async () => {
    expect(await problemsOf({ "pages/about.html": PAGE, "pages/about/index.html": PAGE, "pages/Team.html": PAGE, "pages/team/index.html": PAGE })).toEqual([
      "site/pages/about/index.html:1:1  This page has the same address as site/pages/about.html: /about",
      "site/pages/team/index.html:1:1  This page has the same address as site/pages/Team.html: /team",
    ])
  })

  test("only HTML", async () => {
    expect(await problemsOf({ "pages/index.html": PAGE, "pages/notes.md": "x" })).toEqual([
      "site/pages/notes.md:1:1  Only .html files can be in pages.",
    ])
  })

  test("a website without pages can't be used", async () => {
    const message = "site/ has no pages. Run `powcket site init` in an empty project to see an example."
    await expect(read({ "styles.css": "" })).rejects.toThrow(new SiteError([{ file: "site", line: 1, column: 1, message }]))
  })
})

describe("layouts and components", () => {
  test("are read by name", async () => {
    const { site, problems } = await read({
      "pages/index.html": PAGE,
      "layouts/main.html": "<header></header><pw-slot></pw-slot>",
      "components/news-card.html": "<pw-component post=\"posts\"><a></a></pw-component>",
      "components/blocks/hero.html": "<pw-component><h1></h1></pw-component>",
      "components/blocks/iconItem.html": "<pw-component><i></i></pw-component>",
    })
    expect(problems).toEqual([])
    expect(site.layouts.get("main")!.nodes.map((node) => node.kind === "element" && node.tag)).toEqual(["header", "pw-slot"])
    expect([...site.components.keys()]).toEqual(["news-card"])
    expect(site.components.get("news-card")!.root.attributes[0]).toMatchObject({ name: "post", value: "posts" })
    expect([...site.blocks.keys()]).toEqual(["hero", "iconItem"])
  })

  test("names that can't be used", async () => {
    const card = "<pw-component></pw-component>"
    expect(
      await problemsOf({
        "pages/index.html": PAGE,
        "components/card.html": card,
        "components/News-card.html": card,
        "components/pw-card.html": card,
        "components/parts/a-b.html": card,
        "components/c-d.html": "<div></div>",
      }),
    ).toEqual([
      "site/components/c-d.html:1:1  A component is one <pw-component> with everything inside it.",
      "site/components/card.html:1:1  The name of a component needs a hyphen, such as news-card.html, as HTML requires for names of your own.",
      "site/components/News-card.html:1:1  The name of a component has lowercase letters, digits and hyphens, because HTML doesn't keep capitals.",
      "site/components/parts/a-b.html:1:1  Components can't be in folders, except blocks.",
      "site/components/pw-card.html:1:1  Names that start with pw- are powcket's.",
    ].sort())
  })
})

describe("the rest of the folder", () => {
  test("styles, scripts and public files", async () => {
    const { site } = await read({
      "pages/index.html": PAGE,
      "styles.css": "body { margin: 0 }",
      "scripts/menu.js": "",
      "scripts/lib/a.js": "",
      "public/favicon.svg": "",
      "public/robots.txt": "",
      "public/.hidden": "",
    })
    expect(site.styles).toBe("body { margin: 0 }")
    expect(site.scripts).toEqual(["lib/a.js", "menu.js"])
    expect(site.public).toEqual(["favicon.svg", "robots.txt"])
    expect(site.dir.endsWith("site")).toBe(true)
  })

  test("without styles", async () => {
    expect((await read({ "pages/index.html": PAGE })).site.styles).toBeUndefined()
  })

  test("what powcket writes itself can't be in public", async () => {
    const message = "powcket writes this itself."
    expect(
      await problemsOf({
        "pages/index.html": PAGE,
        "public/files/a.png": "",
        "public/sitemap.xml": "",
        "public/styles.css": "",
        "public/scripts/a.js": "",
      }),
    ).toEqual([
      `site/public/files/a.png:1:1  ${message}`,
      `site/public/scripts/a.js:1:1  ${message}`,
      `site/public/sitemap.xml:1:1  ${message}`,
      `site/public/styles.css:1:1  ${message}`,
    ])
  })
})

describe("site.json", () => {
  const config = (json: unknown) => read({ "pages/index.html": PAGE, "site.json": typeof json === "string" ? json : JSON.stringify(json) })

  test("defaults", async () => {
    const { site, problems } = await config({ name: "Example" })
    expect(problems).toEqual([])
    expect(site.config).toEqual({ name: "Example", url: undefined, language: "en", timezone: "UTC", image: undefined, index: true, files: "link" })
  })

  test("everything", async () => {
    const all = { name: "E", url: "https://www.example.com", language: "ms", timezone: "Asia/Kuala_Lumpur", image: "share.png", index: false, files: "copy" }
    const { site, problems } = await config(all)
    expect(problems).toEqual([])
    expect(site.config).toEqual(all)
  })

  test("a trailing slash in url is fine", async () => {
    expect((await config({ name: "E", url: "https://www.example.com/" })).site.config.url).toBe("https://www.example.com")
  })

  test("mistakes", async () => {
    const problems = async (json: unknown) => (await config(json)).problems.map((problem) => problem.message)
    expect(await problems("{ name: 1 ")).toEqual([expect.stringMatching(/^This isn't valid JSON: /)])
    expect(await problems([])).toEqual(["site.json holds an object, such as { \"name\": \"Example\" }."])
    expect(await problems({})).toEqual(['"name" is missing: the name of the website.'])
    expect(await problems({ name: "E", colour: "red" })).toEqual(['"colour" isn\'t something site.json has.'])
    expect(await problems({ name: "E", url: "https://www.example.com/en" })).toEqual(['"url" must look like https://www.example.com, without a path.'])
    expect(await problems({ name: "E", url: "ftp://example.com" })).toEqual(['"url" must look like https://www.example.com, without a path.'])
    expect(await problems({ name: "E", language: "english" })).toEqual(['"language" must be a language, such as "en" or "ms".'])
    expect(await problems({ name: "E", timezone: "Malaysia" })).toEqual(['"timezone" must be a timezone, such as "Asia/Kuala_Lumpur".'])
    expect(await problems({ name: "E", index: "no" })).toEqual(['"index" must be true or false.'])
    expect(await problems({ name: "E", files: "upload" })).toEqual(['"files" must be "link" or "copy".'])
    expect(await problems({ name: "E", image: "/share.png" })).toEqual(['"image" must be a file in site/public, such as "share.png".'])
  })

  test("missing", async () => {
    const { problems } = await read({ "pages/index.html": PAGE, "site.json": null })
    expect(problems.map(formatProblem)).toEqual(['site/site.json:1:1  site/site.json is missing. It needs at least "name".'])
  })
})

test("the site folder is next to the schema file", async () => {
  const site = await writeSite({})
  const schema = join(dirname(site), "powcket.schema.ts")
  expect(siteDirOf(schema)).toBe(site)
  await mkdir(join(dirname(site), "other"))
  await writeFile(join(dirname(site), "other", "powcket.schema.ts"), "")
  expect(siteDirOf(join(dirname(site), "other", "powcket.schema.ts"))).toBeNull()
})
