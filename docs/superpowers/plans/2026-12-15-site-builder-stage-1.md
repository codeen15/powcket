# Website Builder, Stage 1: Files and Build, Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A `site/` folder next to the schema file becomes a static website filled from powcket's content, with `powcket dev` to work on it and `powcket build` to write it.

**Architecture:** Files are parsed with positions, then checked against the schema into a plan that knows every type and every query. Rendering turns a plan and a `Source` of content into HTML, and knows nothing of files or databases. `build` and `dev` are two users of that one renderer, so what `dev` shows is what `build` writes.

**Tech Stack:** TypeScript on Node 24, parse5 8, Hono, Kysely, Vitest, Playwright.

**Spec:** `docs/superpowers/specs/2026-12-15-site-builder-design.md`

## Global Constraints

- New dependencies of `packages/server`: `parse5` `^8.1.1` and `@powcket/sdk` `workspace:*` (for `toHTML` and `isAllowedLink`). Nothing else. No install scripts, no native code.
- Everything in `packages/server/src/site` is loaded with `import()`, only by `build`, `site init`, and `dev` when there is a `site/` folder. `powcket start` never loads it.
- Without a `site/` folder, nothing changes: no new output, port, route or menu item.
- Content in a build is always published content. There is no option for drafts.
- The output holds no JavaScript from powcket.
- Every mistake has the form `<file>:<line>:<column>  <message>`, with `/` in paths on every system, and all of them are listed at once.
- Tests run on SQLite and PGlite with `describeEachDb` wherever a database is read. `fixtures.ts` has the schema to use, `blogSchema`.
- Text that people read is in sentence case and plain words. Docs change in the task that changes behaviour, except the guide in Task 11.

## Review Focus

1. Content that has braces, such as a title `Use {name} here`, is text: it is never read as a path, and never stops the build. (Task 5)
2. Nothing to show: a singleton that was never published, an empty collection, a relation whose entry was unpublished. The page is built, and `null`, `undefined` and `[object Object]` never appear. (Task 5)
3. Slugs in other scripts (`slugify` keeps them) and addresses that differ only in capitals: the first work, encoded in links and the sitemap. The second are the same file on Windows and macOS, so they are reported as two pages at one address. (Tasks 6 and 8)
4. The CMS stops answering, or the disk fills, halfway through a build: the previous output is still there and complete, and no temporary folder stays behind. (Task 8)
5. Hand-written HTML that isn't simple: inline SVG with `viewBox`, `<noscript>`, `<template>`, optional end tags such as `<li>`. It comes out meaning the same. (Task 1)

## File structure

| File in `packages/server/src/site/` | Responsibility |
|---|---|
| `problems.ts` | Places, problems and `SiteError` |
| `html.ts` | HTML text to nodes with places. Refuses what a parser would silently change |
| `paths.ts` | The `{path \| format}` grammar |
| `values.ts` | Escaping, dates and addresses |
| `read.ts` | The `site/` folder to `SiteFiles` |
| `plan.ts` | The types that `check` makes and `render` uses |
| `types.ts` | What a path leads to, and what has to be included for it |
| `check.ts` | `SiteFiles` and a schema to a `SitePlan`, or problems |
| `content.ts` | `Source`, and a reader on top that pages through lists and remembers them |
| `render.ts` | A page's plan and content to HTML |
| `seo.ts` | The document around a page, structured data, sitemap, robots, warnings |
| `sources.ts` | A `Source` from a database, and one from a server |
| `output.ts` | Writing into a temporary folder and replacing the old output |
| `build.ts` | One build from start to end |
| `serve.ts` | The website in `dev` |
| `starter.ts` | The files `site init` writes, as text in code, because only `.ts` files are packed |

`cli/build.ts` and `cli/site.ts` hold the commands. Tests are `packages/server/test/site-<part>.test.ts`, with shared helpers in `packages/server/test/site.ts`.

---

### Task 1: HTML with places

**Files:** Create `site/problems.ts`, `site/html.ts`, `test/site-html.test.ts`. Modify `packages/server/package.json` (both new dependencies), `pnpm-lock.yaml`.

**Produces:**

```ts
// problems.ts
export type Place = { file: string; line: number; column: number } // both from 1
export type Problem = Place & { message: string }
/** Thrown with everything that is wrong. Its message is one line per problem, sorted by file and place. */
export class SiteError extends Error { readonly problems: Problem[] }
export function formatProblem(problem: Problem): string

// html.ts
export type Attribute = { name: string; value: string; place: Place }
export type ElementNode = { kind: "element"; tag: string; attributes: Attribute[]; children: HtmlNode[]; place: Place }
export type TextNode = { kind: "text"; text: string; raw: boolean; place: Place; placeOf(part: string): Place }
export type HtmlNode = ElementNode | TextNode
export function parseHtml(file: string, text: string): { nodes: HtmlNode[]; problems: Problem[] }
export const VOID_TAGS: ReadonlySet<string>
```

`raw` is true inside `<script>` and `<style>`. `placeOf` gives the place of a piece of text in the file, or the start of the node if it can't be found, such as when it was written with entities. Parse with `sourceCodeLocationInfo: true` and `scriptingEnabled: false` (otherwise `<noscript>` is text), and read a `<template>` through its `content`. Comments are left out.

How the silent changes are found: parse5 reports only the first of these itself.

- `non-void-html-element-start-tag-with-trailing-solidus` from `onParseError`, outside SVG and MathML
- moved out of a table: a node whose source range lies inside that of an element that isn't its ancestor
- split by a block element, or a stray end tag: an element without a source location, other than `tbody`, `tr` and `colgroup`
- dropped: `<html>`, `<head>` or `<body>` in the source, outside comments, `<script>` and `<style>`

- [ ] **Write the tests.** Messages are exact:

```ts
const problems = (text: string) => parseHtml("pages/a.html", text).problems.map(formatProblem)

expect(problems(`<p>x</p>\n  <news-card />`)).toEqual(["pages/a.html:2:3  <news-card> needs a closing tag. HTML has no <news-card />."])
expect(problems(`<table><job-row></job-row></table>`)).toEqual(["pages/a.html:1:8  <job-row> can't be here: HTML moves it out of the <table>. Repeat a <tr> instead, with pw-each."])
expect(problems(`<p>a<div>b</div></p>`)).toEqual(["pages/a.html:1:5  <div> can't be inside <p>: HTML ends the paragraph before it."])
expect(problems(`<body class="x">a</body>`)).toEqual(["pages/a.html:1:1  <body> isn't written here. powcket adds it around the page."])
expect(problems(`a</section>`)).toEqual([]) // harmless: the parser drops it
```

  Also: text directly in a table is reported. Places are right after `\r\n` line endings, and after a character outside the basic plane. No problems for, and unchanged structure of: an inline SVG (`viewBox` keeps its capital), `<noscript><img></noscript>`, `<template><b>x</b></template>`, `<ul><li>a<li>b</ul>`, `<table><tr><td>1</td></tr></table>`, a bare `<tr>`, `<select><option>`, and `<script>if (a < b) {}</script>` (one raw text node, untouched).
- [ ] Run `npx vitest run packages/server/test/site-html.test.ts`, see it fail, implement, see it pass
- [ ] Run `pnpm check`, commit `feat(site): read HTML with places, and refuse what a parser would change`

### Task 2: paths and values

**Files:** Create `site/paths.ts`, `site/values.ts`, `test/site-values.test.ts`.

**Produces:**

```ts
// paths.ts
export type DateFormat = "short" | "medium" | "long" | "year" | "iso"
export type Path = { names: string[]; format: DateFormat | undefined; source: string } // source: as written, with braces
export type Part = string | Path
export function parseText(text: string): { parts: Part[]; problems: { part: string; message: string }[] }
/** A path without braces, as in pw-if="article.cover". */
export function parsePath(text: string): string[] | null

// values.ts
export function escapeHtml(text: string): string
export function escapeCss(text: string): string
export function jsonForScript(value: unknown): string
export function formatDate(value: string, format: DateFormat, locale: { language: string; timezone: string }): string
export const ADDRESS_ATTRIBUTES: ReadonlySet<string> // href, src, action, formaction, poster, cite, data
```

- [ ] **Write the tests:**
  - `parseText("By {post.author.name}, {post.day | long}")` gives `["By ", { names: ["post", "author", "name"], … }, ", ", { names: ["post", "day"], format: "long", … }]`
  - `\{` gives `{`. `}` alone is text. `{`, `{}`, `{a b}` and `{a.}` give `"{" starts a path, such as {news.title}. Write \{ for a brace.` `{a | shout}` gives `"shout" isn't a format. Use short, medium, long, year or iso.`
  - `jsonForScript({ a: "</script><!--" })` has no `<`, and `JSON.parse` gives the same back. Also for U+2028
  - `formatDate` in `en` and `Asia/Kuala_Lumpur`: `2026-12-15T17:00:00.000Z` is `Dec 16, 2026` by default. A date without a time, `2026-12-15`, is the 15th in every timezone. `iso` gives the value as stored. `year` gives `2026`
  - `escapeCss("red;} body{")` can't end a declaration
- [ ] Run, see it fail, implement, see it pass, commit `feat(site): paths between braces, and values escaped for where they go`

### Task 3: the `site/` folder

**Files:** Create `site/read.ts`, `test/site.ts`, `test/site-read.test.ts`.

**Consumes:** `parseHtml`, `Problem`.

**Produces:**

```ts
export type SiteConfig = {
  name: string; url: string | undefined; language: string; timezone: string
  image: string | undefined; index: boolean; files: "link" | "copy"
}
export type HtmlFile = { file: string; root: ElementNode } // file: such as "site/pages/index.html"
export type PageFile = HtmlFile & { address: string; param: string | undefined } // "/news/[slug]", "slug"
export type SiteFiles = {
  dir: string; config: SiteConfig; pages: PageFile[]
  layouts: Map<string, HtmlFile & { nodes: HtmlNode[] }>; components: Map<string, HtmlFile>; blocks: Map<string, HtmlFile>
  styles: string | undefined // what styles.css holds
  scripts: string[]; public: string[] // paths in those folders, with /
}
export function siteDirOf(schemaPath: string): string | null // null without a folder
/** Throws a SiteError if the folder can't be used at all. Otherwise lists the problems next to what could be read. */
export function readSite(dir: string): Promise<{ site: SiteFiles; problems: Problem[] }>

// test/site.ts
/** Writes files into a new temporary folder that is removed after the test, with a valid site.json unless given. */
export function writeSite(files: Record<string, string>): Promise<string>
```

Defaults in `site.json`: `language` `en`, `timezone` `UTC`, `index` true, `files` `link`. `name` is required.

- [ ] **Write the tests:**
  - Addresses: `pages/index.html` is `/`, `pages/about.html` `/about`, `pages/news/index.html` `/news`, `pages/news/[slug].html` `/news/[slug]` with param `slug`
  - Problems, each with its message: a page without exactly one `<pw-page>` at the top (`A page is one <pw-page> with everything inside it.`); a component without exactly one `<pw-component>`; a component name without a hyphen, with capitals, or starting with `pw-`; brackets in a folder name (`Only the file name can have [ ].`); `about.html` next to `about/index.html` (`This page has the same address as site/pages/about/index.html: /about`), also when only capitals differ; a `files` folder or `sitemap.xml` in `public` (`powcket writes this itself.`), but not `robots.txt`
  - `site.json`: an unknown key, a `url` with a path, an unknown `language` or `timezone` (ask `Intl`), and invalid JSON, each naming the key
  - Hidden files such as `.DS_Store` are skipped. No `pages` folder gives a `SiteError`: `site/ has no pages. Run \`powcket site init\` in an empty project to see an example.`
- [ ] Run, see it fail, implement, see it pass, commit `feat(site): read the site folder`

### Task 4: check against the schema

**Files:** Create `site/plan.ts`, `site/types.ts`, `site/check.ts`, `test/site-check.test.ts`.

**Consumes:** `SiteFiles`, `Path`, `parseText`, `parsePath`, `ParsedSchema`, and `parseQuery` from `content/query.ts` to check filters.

**Produces:**

```ts
// types.ts
export type ValueType =
  | { kind: "entry" | "entries"; entity: ParsedEntity }
  | { kind: "block" | "blocks"; types: ParsedBlock[] }
  | { kind: "file" | "text" | "number" | "boolean" | "date" | "richtext" | "json" }
export type Include = { [field: string]: true | { include: Include } }

// plan.ts
export type JsonTemplate = string | number | boolean | null | Part[] | JsonTemplate[] | { [key: string]: JsonTemplate }
export type ListQuery = {
  collection: string; where: JsonTemplate | undefined; orderBy: Record<string, "asc" | "desc"> | undefined
  limit: number | undefined; offset: number; include: Include
}
export type Test = { names: string[]; equals: string | undefined; not: boolean }
export type TemplateAttribute = { name: string; parts: Part[]; as: "text" | "address" | "css" | "file"; place: Place }
export type Template =
  | { kind: "text"; parts: Part[] }
  | { kind: "raw"; text: string }
  | { kind: "richtext"; names: string[] }
  | { kind: "element"; tag: string; attributes: TemplateAttribute[]; children: Template[]; place: Place }
  | { kind: "image"; names: string[]; attributes: TemplateAttribute[]; place: Place } // <img src="{a file}">
  | { kind: "each"; name: string; list: ListQuery | string[]; body: Template[] }
  | { kind: "if"; tests: Test[]; body: Template[] }
  | { kind: "component"; name: string; values: Record<string, string[] | Part[] | boolean>; className: Part[] | undefined; slot: Template[] }
  | { kind: "blocks"; names: string[] }
  | { kind: "slot"; fallback: Template[] }
  | { kind: "script"; attributes: TemplateAttribute[]; body: string | { json: ListQuery | string[] } | { linkedData: JsonTemplate }; place: Place }
export type ComponentPlan = { takes: Record<string, ValueType>; body: Template[]; head: Template[] }
export type PagePlan = {
  file: string; address: string; place: Place
  /** For a page per entry: the name it uses, the field in the address, and which entries. */
  each: { name: string; field: string; query: ListQuery } | undefined
  layout: Template[] | undefined; body: Template[]; head: Template[]
  title: Part[]; description: Part[]; image: Part[]; date: Part[]; redirectFrom: Part[]
  type: "website" | "article"; noindex: boolean
}
export type SitePlan = {
  config: SiteConfig; styles: string | undefined; pages: PagePlan[]
  components: Map<string, ComponentPlan>; blocks: Map<string, ComponentPlan>
  /** Each singleton that is used, with what any page needs of it. */
  singletons: Map<string, Include>
}

// check.ts
export function checkSite(site: SiteFiles, schema: ParsedSchema): { plan: SitePlan; problems: Problem[] }
```

How includes are found: every component is checked once, after the components it uses, and gives back what it needs of each thing it takes. Where it is used, that is added to what the caller needs of the value it passes, until it reaches a list, a page's entry or a singleton. A slot's content belongs to the caller. `content/include.ts` fills references inside blocks but nothing below them, so `block.by.name` works and `block.by.company.name` is too deep. Elsewhere the limit is 3 levels.

Several block types: a path is fine if one of them has the field and all that have it agree on its type. `type` and `id` are text.

- [ ] **Write the tests** on `blogSchema`, in four groups.
  - *Paths:* `{post.titel}` gives `"posts" has no field "titel". Did you mean "title"?` (a suggestion only within 2 edits). `{pots.title}` gives `Nothing here is called "pots".` with a suggestion too. `{post.cover}` in text gives `{post.cover} is a file. Use it in src or href.` Likewise exact messages for a boolean, blocks, a relation, JSON, and rich text inside `<p>` (`{post.text} is formatted text, which can't be inside <p>. Use a <div>.`) or in an attribute. A format on something that isn't a date. `onclick="{post.title}"` and `srcdoc` (`Content can't be used in onclick. Use pw-json in a script.`). `site.name` works, and means the singleton if there is one called `site`
  - *Lists and conditions:* `pw-each="post in posts"`, in a relation with many, and in blocks. A name that is already used or is a singleton. An unknown collection. `pw-where` that isn't JSON, or that `parseQuery` refuses, at the attribute's place. `pw-sort="-publishedAt"`. `pw-limit="0"`. `pw-where` on a relation or without `pw-each`. An unknown `pw-` attribute, with a suggestion. `pw-if="post.kind == news"`, and `== nwes`, which isn't one of the choices. `pw-if` next to `pw-each` ends up inside the list, so it is asked for each entry
  - *Components:* an unknown tag with a hyphen (`There is no component <news-crad>. Did you mean <news-card>?`). Something passed that it doesn't take, or of the wrong type. A capital in the name of something it takes (`"heroImage" has to be lowercase, because HTML doesn't keep capitals in attributes.`). A component that uses itself, directly or through another, which names the circle. A block type without a file: `There is no site/components/blocks/quote.html, and "body" can have a quote.`
  - *Pages:* `[slug].html` without `each`, and `each` without brackets. `[title].html` (`Only a slug field or id can be in an address.`). `pw-where` on `<pw-page>` becomes part of the page's query. An unknown layout, and a layout without a slot. `<title>` in `<pw-head>` (`Use title on <pw-page>.`)
  - *Includes,* as data: a card that shows `post.cover` and `post.author.company.name`, used in a list on a page through another component, gives `{ cover: true, author: { include: { company: true } } }` on that list. One level deeper gives `This goes through 4 links, and powcket follows 3.`
- [ ] Run, see it fail, implement `types.ts`, then `check.ts`, see it pass
- [ ] Commit `feat(site): check pages and components against the content types`

### Task 5: render

**Files:** Create `site/content.ts`, `site/render.ts`, `test/site-render.test.ts`.

**Consumes:** `SitePlan`, `values.ts`, `toHTML` and `isAllowedLink` from `@powcket/sdk/richtext`.

**Produces:**

```ts
// content.ts
export type SourceQuery = { where?: unknown; orderBy?: Record<string, "asc" | "desc">; limit: number; offset: number; include: Include }
export interface Source {
  find(collection: string, query: SourceQuery): Promise<EntryJson[]>
  singleton(name: string, include: Include): Promise<EntryJson | null>
}
export interface Reader {
  /** Every matching entry, read 500 at a time. The same query is only asked once. */
  list(query: Omit<SourceQuery, "limit" | "offset"> & { collection: string; limit: number | undefined; offset: number }): Promise<EntryJson[]>
  singleton(name: string, include: Include): Promise<EntryJson | null>
}
export function createReader(source: Source): Reader

// render.ts
export type Rendered = {
  address: string; entry: EntryJson | undefined
  title: string; description: string; image: MediaFile | string | undefined; date: string | undefined; redirectFrom: string | undefined
  head: string; body: string
  links: { address: string; place: Place }[] // to this website
  files: Map<string, MediaFile> // by url, everything from content the page links to
  warnings: Problem[]
}
/** The addresses a page file makes. One, or one for each entry. */
export function addressesOf(page: PagePlan, reader: Reader): Promise<{ address: string; entry: EntryJson | undefined }[]>
export function renderPage(plan: SitePlan, page: PagePlan, at: { address: string; entry: EntryJson | undefined }, reader: Reader): Promise<Rendered>
```

The store refuses an answer with more than 20,000 included entries (`bad_query`, with an issue at `include`). `list` then asks again with half as many, down to one.

- [ ] **Write the tests** with a `Source` made of plain objects. `html(files, content)` in `test/site.ts` runs read, check and render, and returns a page's body.
  - Every row of the spec's mapping table. Every example under "Lists and conditions" and "Components" in the spec, with its HTML
  - `<img src="{post.cover}">` gets `alt`, `width` and `height`. `alt=""` in the file stays. Without a cover there is no `<img>` at all
  - An attribute whose only content is an empty value is left out. `href="/news/{post.slug}"` encodes the slug
  - `href="{post.title}"` with `javascript:alert(1)` in the title: no `href`, and the warning `{post.title} is "javascript:alert(1)", which can't be linked to.`
  - Content with `<b>`, `"`, `&` and `{name}` comes out as that text, in text, attributes, JSON and linked data
  - Nothing published anywhere: no `null`, `undefined` or `[object Object]` in the page
  - The same `<script>` and the same thing in `<pw-head>` from a component used ten times is there once, in the order of first use. `pw-json` scripts are always kept
  - `pw-json="posts"` has files as objects and relations as ids. It can't end its script
  - Linked data: `"{post.day}"` alone keeps its type, an empty value leaves out its key, and text around a path is joined
  - A class on a component is added to its outer element's, also when that has none
  - `list` with 1,200 entries asks 3 times, and a second page with the same list asks nothing. An `include` refusal halves the page size and gives every entry once
- [ ] Run, see it fail, implement, see it pass, commit `feat(site): draw pages from content`

### Task 6: the document and SEO

**Files:** Create `site/seo.ts`, `test/site-seo.test.ts`.

**Produces:**

```ts
export type Extras = { files(url: string): string; bodyEnd?: string } // files: where a file is linked; bodyEnd: only used by dev
export function toDocument(plan: SitePlan, page: PagePlan, rendered: Rendered, extras: Extras): string
export function sitemap(config: SiteConfig, pages: { address: string; changed: string | undefined }[]): string
export function robots(config: SiteConfig): string
/** `known` has every address of this website: pages, scripts, and what is in public. */
export function siteWarnings(plan: SitePlan, pages: { page: PagePlan; rendered: Rendered }[], known: ReadonlySet<string>): Problem[]
export function redirectPage(config: SiteConfig, to: string): string
/** "/news/kopi-o" with every part encoded, as links and the sitemap need it. */
export function encodeAddress(address: string): string
```

- [ ] **Write the tests:**
  - A whole document for an article, compared as text: doctype, `lang`, charset, viewport, title, description, canonical, `og:` (`title`, `description`, `type`, `url`, `image`, `site_name`), `twitter:card`, `/styles.css?v=<first 8 of its SHA-256>`, then the page's own head. Image addresses are complete
  - `Article` has `datePublished` from `date`, or else `publishedAt`, and `dateModified` from `updatedAt`. The home page has `WebSite`. Nothing empty is written
  - Without `url` (in `dev`), tags that need a complete address are left out
  - `noindex`, and `index: false` for all: the robots tag, and not in the sitemap. `robots()` with `index: false` says `Disallow: /`
  - The sitemap encodes `/berita/咖啡` and escapes `&`. `changed` is the entry's `updatedAt`
  - Each warning in the spec, with its place: `This page has no description.`, `2 pages have the title "News": /news and /archive.` (one warning, not two), `This page has 2 <h1>. Search engines expect one.`, `This image has no alt text.`, `There is no page at /abuot.` Links with `#part` and `?query` are looked up without them, and `/about/` is `/about`. `404` gets no description warning and isn't in the sitemap
  - `redirectPage` has an immediate refresh, a canonical link and a plain link, all escaped
- [ ] Run, see it fail, implement, see it pass, commit `feat(site): search engine data, sitemap and warnings`

### Task 7: content from a database or a server

**Files:** Create `site/sources.ts`, `test/site-sources.test.ts`. Modify `cli/remote.ts`: `get` becomes `ask(url, path, token, scope, body?)`, which sends a `POST` with JSON when there is a body, and is exported.

**Produces:**

```ts
export type SiteContent = {
  schema: ParsedSchema
  source: Source
  /** The bytes of a file, for "files": "copy". Null if storage doesn't have it. */
  openFile(file: MediaFile): Promise<ReadableStream<Uint8Array> | null>
  close(): Promise<void>
}
export function contentFromStore(options: { store: Store; schema: ParsedSchema; stage: Stage; filesBase: string; storage: Storage }): SiteContent
export function contentFromDatabase(settings: { databaseUrl: string; files: string | undefined; publicUrl: string | undefined }): Promise<SiteContent>
export function contentFromServer(url: string, token: string): Promise<SiteContent>
/** Only reachable on this computer, so no visitor could load it. */
export function isLocalFile(url: string): boolean
```

`contentFromDatabase` uses `openExisting`, the schema of `latestRevision`, and as `filesBase` the files domain, then `publicUrl`, then `http://127.0.0.1` so that `isLocalFile` recognises it. It writes nothing to the database. `contentFromServer` uses `fetchSchema`, `POST /api/content/<name>/query`, and `GET /api/singletons/<name>?q=`.

- [ ] **Write the tests,** with `describeEachDb` and a served app from `test/access.ts`: the same queries, with a filter, order, includes and blocks, give the same from both. Drafts are never in them. A database without content types: `This database has no content types yet. Run \`powcket dev\` first.` A server without a valid token gives the messages `remote.ts` has. A database that is read is unchanged (`dump` before and after)
- [ ] Run, see it fail, implement, see it pass, run all of `packages/server`, commit `feat(site): read content from a database or a server`

### Task 8: `powcket build`

**Files:** Create `site/output.ts`, `site/build.ts`, `cli/build.ts`, `test/site-build.test.ts`. Modify `cli.ts`.

**Produces:**

```ts
// output.ts
export interface Output {
  /** `path` is relative, with /. Throws a SiteError if it is already taken, also when only capitals differ. */
  write(path: string, content: string | ReadableStream<Uint8Array>, from: Place): Promise<void>
  finish(): Promise<void>  // replaces the old output
  discard(): Promise<void> // leaves it as it was
}
export function openOutput(dir: string): Promise<Output>

// build.ts
export type BuildResult = { pages: number; warnings: Problem[]; ms: number }
export function buildSite(options: { siteDir: string; out: string; strict: boolean; content: SiteContent }): Promise<BuildResult>
```

The temporary folder is `<out>.powcket-<random>` next to the output, so that replacing is a rename: old away, new in, old deleted, with the old one put back if the second fails. A made folder has a `.powcket-build` file, and only an empty folder or one with that file is replaced. Otherwise: `<out> isn't empty and wasn't made by powcket, so it was left alone. Choose another folder with --out.`

`cli.ts`: `build` takes `--out` (default `dist`), `--strict`, `--database`, `--url`, `--files` and `--public-url`. `POWCKET_FILES` and `POWCKET_PUBLIC_URL` count for it too. With `--url`, `--files` and `--public-url` are refused. Add it to `USAGE`.

- [ ] **Write the tests:**
  - Output paths: `/` is `index.html`, `/about` is `about/index.html`, `404` is `404.html`. `public`, `scripts` and `styles.css` are copied byte for byte, and a `robots.txt` in `public` replaces powcket's. The whole list of files is compared
  - The same website built from SQLite, from PGlite and with `--url` gives the same bytes in every file
  - Linked files keep the API's address. If one is local, the build fails with one problem for the whole build: `Images and documents would be linked to http://127.0.0.1, which only this computer can reach. Set a files domain in Settings, give --public-url, build with --url, or set "files": "copy" in site.json.` A website without such files builds
  - `"files": "copy"`: pages use `/files/<id>/<name>`, the bytes are the same, each is written once, and one over 25 MB warns. A file that is gone from storage is a warning, not a crash
  - `redirect-from`: a page at the old address. Not starting with `/`, or the address of a real page, is a problem. Characters that Windows can't have in a file name give a warning and no page
  - An entry without a slug: no page, and the warning `1 entry of "posts" has no slug, so it has no page.` A slug in another script is written under its own name. `/About` and `/about` from two entries are a problem
  - Drafts and unpublished changes are nowhere in the output, searched as text
  - A source that fails on the third page: exit code 1, the previous output is unchanged, and no temporary folder is left. The same when stopped with the abort signal
  - A folder that isn't powcket's is left alone. Without `url` in `site.json`: `site/site.json needs "url", the address the website will have, such as https://www.example.com.`
  - Command line: all problems on stderr and exit code 1. Warnings with exit code 0, or 1 and no output with `--strict`. On success: `Built 12 pages in 0.4 seconds to dist.` `powcket --help` lists the command and its options
- [ ] Run, see it fail, implement, see it pass
- [ ] Measure 500 posts on SQLite with linked files, and add the number to `docs/measurements.md`. If it is over 5 seconds, find out why before going on
- [ ] Commit `feat: powcket build writes the website`

### Task 9: the website in `powcket dev`

**Files:** Create `site/serve.ts`, `test/site-serve.test.ts`. Modify `cli/dev.ts`, `server.ts`, `preview.ts`, `api/app.ts`, `api/preview.ts`.

**Produces:**

```ts
// server.ts
// ServerOptions: websiteFor?: (adminHost: string) => string | undefined  — the website when Settings has none
//                onLiveChange?: () => void                               — something live changed
// RunningServer: content(): { store: Store; schema: ParsedSchema; filesBase(): Promise<string>; storage: Storage }  — as of now, also after a reload

// serve.ts
export type SiteServer = {
  port: number
  /** The website's address for someone who has the admin open at this host. Always the other name. */
  addressFor(adminHost: string): string // "127.0.0.1:4400" → "http://localhost:4401"
  changed(): void // reloads open pages
  close(): Promise<void>
}
export function serveSite(options: {
  siteDir: string; firstPort: number; adminPort(): number
  content(): ReturnType<RunningServer["content"]>; auth(): Auth
}): Promise<SiteServer>
```

- It listens on `127.0.0.1` and, where it exists, `::1`, on the first free port of the ten after the admin's. With `--port 0` it takes any. It starts before the server, because the server needs its address.
- Addresses: files in `public` and `scripts`, `styles.css`, then pages, then `[slug]` pages by looking up the entry. `/about/` goes to `/about`. Otherwise `404.html` with status 404. Every answer is `no-store`. Paths can't leave `site/`.
- The site folder is read again after a change (`watch` with `recursive`, settling for 100 ms). Open pages reload through server-sent events at `/_powcket/changes`, also after `onLiveChange` and a schema reload.
- With a key in `powcket-preview` that `auth.accessForToken` accepts as a preview key, the page is drawn with `stage: "draft"`. With one it doesn't accept: status 403 and `This preview has expired. Open it again from the editor.`
- The script added at the end of the body follows the messages of `packages/sdk/src/preview.ts` (`powcket:ready`, `powcket:changed`). The admin's origin is this page's with the other name and the admin's port, so nothing else is listened to.
- A problem is drawn as a page with status 500, with every problem escaped, and it reloads when fixed.

- [ ] **Write the tests:**
  - Through `runCli(["dev", …])` as in `dev.test.ts`: with `site/`, the output has `Website   http://localhost:<port>`. Without it, the output is what it was, and no second port is open
  - Every kind of address above. `/../powcket.schema.ts` and its encoded forms give 404. The next port is taken: it uses the one after
  - Publishing sends a change event, and saving a draft doesn't. Saving a file in `site/` does. A mistake shows its line, and the next save repairs it
  - A preview key shows the draft, also of an entry that was never published. Without one, the published version. An old key gives 403. A draft without a title draws an empty place
  - `POST /api/preview` with nothing in Settings gives `http://localhost:…`, and `http://127.0.0.1:…` when asked at `localhost`. An address in Settings wins. The admin's policy allows framing that address. Under `powcket start` nothing changes
  - The page has the script in `dev`. A build of the same website doesn't contain `_powcket` or `powcket:`
- [ ] Run, see it fail, implement, see it pass, run `pnpm check`, commit `feat: powcket dev serves the website, with live reload and preview`

### Task 10: `powcket site init`, an example and browser tests

**Files:** Create `site/starter.ts`, `cli/site.ts`, `test/site-init.test.ts`, `examples/simple-site/` (`powcket.schema.ts`, `seed.ts`, `site/`, `package.json`, `LICENSE` (MIT), `README.md`), `apps/admin/e2e/website-builder.spec.ts`. Modify `cli.ts`, `scripts/smoke.ts`, `packages/schema/test/boundaries.test.ts` (the example is MIT and imports nothing from the server).

**Produces:** `powcket site init`, taking `--schema`. `STARTER_SITE: Record<string, string>`, paths and contents.

- [ ] **The starter:** `site.json`, `styles.css` with colours, fonts and spacing as variables in `:root`, `layouts/main.html`, `pages/index.html` and `pages/404.html`. It uses no content types, because it can't know them, and shows mapping in text that people can follow. Tests: it builds without a problem or a warning on an empty schema with a `url`. An existing `site` folder is left alone: `There is already a site folder here, so nothing was written.` The output says to restart `powcket dev`
- [ ] **The example:** a small company website with placeholder names. A home page from a singleton, news with a page per entry, a page of blocks, a card component used in two places, a menu script of its own, a library from a CDN with `integrity`, linked data in the layout, and old addresses. `seed.ts` fills it through the SDK. A test builds it with `--strict` and no warnings
- [ ] **In a browser:** the example in `dev`. Edit a title in the admin with the preview open and see it there before publishing. Publish, and an open page of the website updates. Click through the card, the menu script and the CDN library (answered by the test, not the network). From a script on the website, `fetch` to the admin's `/api/auth` with `credentials: "include"` can't be read, a `POST` is refused, and `document.cookie` has no session. axe finds nothing on the built pages
- [ ] **Smoke:** from the installed tarballs, `npx powcket site init` and `npx powcket build` make a website, after the numbers are measured. Run `node scripts/smoke.ts --budgets scripts/budgets.json`. Install size goes up by about 1 MB plus the SDK, which must stay under the budget. Ready time and idle memory stay as they were
- [ ] Run `pnpm check`, `pnpm --filter admin e2e` and the smoke script. Commit `feat: powcket site init, with an example website`

### Task 11: the guide, and a real website

**Files:** Create `docs/website.md`. Modify `README.md`, `docs/README.md`, `docs/getting-started.md`, `docs/preview.md`, `docs/webhooks.md`, `docs/hosting.md`, `CHANGELOG.md`.

- [ ] **`docs/website.md`:** when to use it and when to go headless; the folder; pages; mapping with its table; lists; components; blocks; styles; scripts and CDN links, with `integrity`; `pw-json` and that all of its fields become public; SEO; old addresses; files, linked or copied, and what happens when powcket is off; building on Cloudflare Pages and on Firebase with `--url`, a `read` token and a webhook; what it doesn't do. It says that comments aren't kept in the output, and that the output contains no code of powcket's, so its licence doesn't reach the website. Check each host's steps against its current documentation while writing
- [ ] **The others:** the README says in one place that powcket can be headless or have the website included. The changelog has an entry under Unreleased
- [ ] **Try it on real content:** copy `../tmrnd-site` with its database to the scratch folder, so the original stays untouched. Build its home page, insights, one insight with its blocks, and solutions with `"files": "copy"`. Write down what was awkward. Fix what is a mistake in this stage, and list the rest for the user before stage 2. Nothing of it is committed to this repo
- [ ] Run `pnpm check`, commit `docs: a guide for the website builder`

## Order and size

1 → 2 → 3 → 4 → 5 → 6, then 7 → 8, then 9, 10, 11. Each builds on the one before. Task 4 is the largest, and the one whose mistakes would spread furthest.
