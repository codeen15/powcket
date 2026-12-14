# Website builder

This builds on the v1 design (`2026-12-12-powcket-v1-design.md`) and the preview and webhooks design (`2026-12-14-milestone-7-preview-and-webhooks-design.md`), which still hold except where this one says otherwise. Today powcket holds content, and a website is always a project of its own that reads it.

**Status:** approved on 2026-12-15.

The work is four stages, and each is useful without the next. This document sets the direction for all four and designs **stage 1** in full. Stages 2 to 4 each get their own design before they are built.

## Intent

One powcket project can hold the content and the website. Developers design pages by dragging HTML elements and styling them with CSS classes, connect them to content, and add their own JavaScript. powcket turns that into a static website.

**Why:** today a website means a second repo, with its own framework, build and deploy. Many projects don't need that. Those that do keep using powcket headless, exactly as now.

## Decided by you

- Headless use stays. The website builder is for people who don't want two repos, and whoever needs full control picks their own framework.
- Developers drag and drop HTML elements (div, text, images and the rest), and style them with CSS classes.
- Pages and components are filled from content, such as a home page from the `homePage` entry, and components can be reused.
- People can add their own JavaScript, and scripts from a CDN.
- The website supports search engines (SEO) and AI answers. You wrote "AGO". I read it as AEO and GEO, answer and generative engine optimisation.
- Later: publishing to services such as Cloudflare Pages and Firebase, and custom domains.
- The design is kept in files next to `powcket.schema.ts`, and the visual builder writes those files. (Option B below.)
- Images and documents are linked to powcket, at the address the API gives. Copying them into the website is an option.

Everything else is my call. The ones most worth checking are under "Calls to check".

## Approaches considered

| Approach | Trade-off | Result |
|---|---|---|
| A. Design in the database, like Webflow | No files at all, and the simplest editor to build. But no git history or review, moving a design to the live site needs its own export and import, and code editors can't work on it | Rejected |
| B. Design in files, written by the visual builder or by hand | One repo and one commit, and the same rules as content types: edit locally, or unlock in production and pull. The builder has to change HTML and CSS without damaging what someone wrote by hand | **Picked by you, recommended by me** |
| C. Embed an existing editor, such as GrapesJS | The fastest way to a working canvas. But it has its own format and interface, so content mapping, components and the admin's look would be fitted around it | Rejected |

## The four stages

| Stage | What people get |
|---|---|
| **1. Files and build** | The `site/` folder, content mapping, components, SEO, live reload in `powcket dev`, and `powcket build`, whose output works on any static host |
| **2. Visual builder** | A Website page in the admin: pages, a canvas, layers, classes, content mapping and scripts, all by clicking and dragging |
| **3. Publishing** | Connect Cloudflare Pages or Firebase, and publish from the admin, also by itself when content goes live |
| **4. Custom domains** | Connect a domain through the host, or let powcket serve the website on a domain of its own |

Stage 1 comes first because the visual builder edits these files and shows what this build draws. If the format is wrong, it's cheap to find out here and expensive in stage 2.

## Goals of stage 1

- A developer makes a complete website with nothing but powcket: pages, one page per entry, shared layouts, reusable components, styles and scripts.
- A mistake in a mapping, such as a field that doesn't exist, stops the build and names the file, line and column.
- Saving a file or a draft shows in the browser without reloading by hand.
- `powcket build` writes a folder that works on any static host, from the database or from a running server.
- Every page has correct search engine data without extra work.
- The content of `tmrnd-site` can become a website with it. That is the real test.

## Non-goals

In stage 1:

- The visual builder, publishing to hosts, and domains. Until stage 3, the host builds the website: it runs `powcket build --url`, and a webhook starts it, as `docs/webhooks.md` describes.
- Preview of drafts in production. In stage 1 it works in `powcket dev`. Stage 2 adds it for production, because its canvas needs the same thing.

In every stage, unless we decide otherwise:

- Bundling, TypeScript, Sass or npm packages in the website. Plain CSS and JavaScript, modules and import maps included, go out as written. Whoever needs more is better off headless.
- A programming language in the pages. Conditions are "has a value" and "equals". Anything beyond that is JavaScript.
- Pages drawn on request, visitor accounts and form handling. A form can post to another service.
- Translations, which powcket's content doesn't have either.
- Image resizing.

Splitting a long list over several pages is left out of stage 1, but I expect it soon after. Until then a list shows everything, or its first few.

## Anti-goals (it has failed if)

- Someone who uses powcket headless notices any of this: more in their menu, a slower start, or another API.
- A developer gets stuck because the visual builder can't do something that the file can.
- The visual builder reformats or loses what someone wrote by hand.
- A draft, or anything else that isn't published, ends up on the website.
- A website's own script can act as whoever is logged in to the admin.
- The website's pages stop working when powcket is switched off. Only linked images and documents may, and not with `"files": "copy"`.
- A website goes live with images that only its developer's computer can show.

## The `site` folder

powcket looks for `site/` next to the schema file. Without it, nothing changes for anyone.

```
powcket.schema.ts
site/
  site.json                   name, address and language
  styles.css                  the website's classes
  layouts/main.html           what pages share, such as the header and footer
  pages/index.html            /
  pages/about.html            /about
  pages/news/index.html       /news
  pages/news/[slug].html      /news/..., one for each entry
  pages/404.html              for addresses that don't exist
  components/news-card.html   <news-card>
  components/blocks/hero.html draws the content block "hero"
  scripts/menu.js             /scripts/menu.js
  public/favicon.svg          /favicon.svg, copied as it is
```

`powcket site init` makes the folder, with a small home page that shows how mapping works. It leaves an existing folder alone.

`site.json`:

```json
{ "name": "Example", "url": "https://www.example.com", "language": "en", "timezone": "Asia/Kuala_Lumpur" }
```

`url` is the live address. Links for search engines need it, so `powcket build` refuses to run without it. `powcket dev` doesn't need it. `image` (a file in `public`) and `index: false` are optional, see SEO. So is `files`, see `powcket build`.

## Pages and layouts

```html
<pw-page layout="main" each="article in news"
  title="{article.title}" description="{article.summary}" image="{article.cover}" type="article">

  <article class="article">
    <h1>{article.title}</h1>
    <p class="meta">{article.publishedAt | long}</p>
    <img class="article-cover" src="{article.cover}">
    <div class="prose">{article.body}</div>
  </article>

  <script src="/scripts/share.js" defer></script>
</pw-page>
```

- A page file holds one `<pw-page>`. The file's place is its address.
- **One page per entry:** a file named `[slug].html` needs `each`, which gives the collection and the name the page uses for the entry. The name between brackets is a `slug` field or `id`. An entry without a slug gets no page, and the build says so. `pw-where` on `<pw-page>` leaves entries out.
- Two pages with the same address stop the build.
- A layout is the body of the page, with `<pw-slot></pw-slot>` where the page goes. Without `layout`, `main` is used if it exists, and `layout="none"` uses none.
- `<pw-head>` in a page, layout or component adds to the page's head, such as fonts, a CDN stylesheet or analytics. What is there twice is written once.
- powcket writes the doctype, `<html lang>`, the character set, the viewport, the link to `styles.css` and the SEO tags.

## Content mapping

One way to place content: a path between braces, as in `previewUrl`. It works in text and in attributes.

A path starts with the name of a singleton, or with a name given by `each`, by a page or by a component. `site.name` and `site.url` work everywhere. A name given in the file can't be the same as a singleton. If a project has a singleton called `site`, that name means the singleton.

| A field of type | `{path}` in text gives | Also |
|---|---|---|
| text, slug, select, number | The value, escaped | |
| richtext | Safe HTML, from the SDK's `toHTML` | Can't be inside `<p>` or in an attribute, and the build says to use a `<div>` |
| date | The date in the website's language and timezone, such as 15 Dec 2026 | `\| short`, `\| long`, `\| year`, and `\| iso` for `<time datetime>` |
| media | | In `src` or `href` it is the file's address. `<img>` also gets `alt`, `width` and `height`, unless the file sets them |
| relation to one entry | | `{article.author.name}` |
| boolean, blocks, many relations | | For `pw-if` and `pw-each` |
| json | | Only in `pw-json` |

Every entry also has `id`, `createdAt`, `updatedAt` and `publishedAt`. An empty value draws nothing. `\{` writes a brace. Braces in `<script>` and `<style>` are left alone.

### Lists and conditions

```html
<news-card pw-each="article in news" pw-sort="-publishedAt" pw-limit="3" article="{article}"></news-card>

<li pw-each="item in solutions" pw-where='{ "area": "{area.id}" }'>{item.title}</li>

<img pw-if="article.cover" src="{article.cover}">
<span pw-if="job.jobType == Intern">For students</span>
<p pw-unless="article.summary">No summary yet.</p>
```

- `pw-each` repeats its element for each entry of a collection, each block of a blocks field, or each entry of a relation with many.
- `pw-where` takes the API's filters as JSON, with paths allowed as values. `pw-sort`, `pw-limit` and `pw-offset` complete it. These four only work on collections. Without a limit, a list has every entry.
- `pw-if` and `pw-unless` ask whether there is a value (`false`, an empty text and an empty list count as none), or whether it equals something. Next to `pw-each`, they are asked for each entry.
- The build finds out from the paths which relations and files to include. The API's limit of three levels applies, and a deeper path is an error.

### Components

```html
<!-- components/news-card.html -->
<pw-component article="news" featured="boolean">
  <a class="news-card" href="/news/{article.slug}">
    <img pw-if="article.cover" src="{article.cover}">
    <h3>{article.title}</h3>
    <pw-slot></pw-slot>
  </a>
</pw-component>
```

- The file name is the tag, and needs a hyphen, as HTML requires for names of your own. A name that starts with `pw-` isn't allowed.
- Attributes of `<pw-component>` are what it takes: the name of a collection, `text`, `number`, `boolean`, `date`, `media` or `richtext`. Their names are lowercase letters and digits, because HTML doesn't keep capitals in attributes. The build checks what is passed. Something that isn't passed is empty.
- A component only sees what it is given, and singletons. That is what makes it reusable.
- A class on the tag where it is used is added to the component's outer element.
- Components can use other components. One that ends up in itself is an error.
- They exist only during the build. The website gets plain HTML.

### Blocks

`<pw-blocks of="page.body"></pw-blocks>` draws a blocks field in the editor's order, each with `components/blocks/<type>.html`, where the block is called `block`. So editors arrange sections, and developers decide how each looks. If the field allows a block that has no file, the build fails and names it.

## Styles and scripts

- **Styles:** `styles.css` goes out as written, on every page. There is no other place for styles and no hidden CSS, so classes are all there is. Other stylesheets go in `public` or come from a CDN, through `<pw-head>`. The starter keeps colours, fonts and spacing as CSS variables in `:root`, which the visual builder will offer as choices.
- **Scripts:** a `<script>` in a page, layout or component, inline, from `/scripts/` or from a CDN. A script in a component that is used ten times on a page is written once.
- **Content for scripts:** `<script type="application/json" id="jobs" pw-json="jobs"></script>` writes a collection, entry or field as JSON, escaped so it can't end the script. It takes `pw-where` and the others too. All of its fields become public on the page, and the docs say so.
- powcket adds no JavaScript of its own to the website.

## SEO and AI answers

For each page, without asking:

- `<title>` and the description, from `<pw-page>`. Without a title, the site's name.
- The canonical address, Open Graph and Twitter card tags, with `image` or the one from `site.json`.
- `type="article"` adds `Article` structured data: headline, description, image, and published and changed dates. The home page gets `WebSite`. The published date is when the entry first went live in powcket. `date="{article.date}"` on `<pw-page>` gives another, which imported articles such as those in `tmrnd-site` need.
- Other structured data is a `<script type="application/ld+json">`, in which paths work as values and are escaped for JSON. An organisation's data goes in the layout.

And for the website: `sitemap.xml` with the date each entry changed, and `robots.txt` that names it, unless `public` has its own. `noindex` on `<pw-page>` keeps a page out of both the sitemap and search engines, and `"index": false` in `site.json` does so for the whole website, such as for a test version.

**Old addresses:** `redirect-from="{article.oldAddress}"` writes a page at the old address that sends people and search engines to the new one, on any host. Stage 3 adds real redirects (301) for the hosts it knows. The 40 articles in `tmrnd-site` with an `oldAddress` need this.

**Warnings** while building: no title or description, the same title on two pages, no `<h1>` or more than one, an image without alt text, and a link to a page of this website that doesn't exist. `--strict` makes them fail the build, for CI.

**For AI answers**, what counts is the same: complete HTML without JavaScript, clear headings, structured data and correct dates. I said there would be an `llms.txt`, and I'm leaving it out: Google says that its AI answers don't use it and need no special files. A hand-written one can go in `public`.

## `powcket build`

```
powcket build [--out dist] [--strict] [--database <address> [--public-url <address>] | --url <address>]
```

- It reads published content from the database, or with `--url` from a running powcket, with a `read` token in `POWCKET_TOKEN`. That is what a host's build uses: `npx powcket build --url https://cms.example.com`.
- It checks `site/` against the content types of where it reads from, so a page can't use a field that isn't live yet.
- **Files are linked.** Images and documents from content keep the address the API gives them: the files domain, or else powcket's own. Those never change and can be cached for a year, large videos work, and a deleted file is gone at once from powcket.
- **A link that only works on this computer stops the build,** because visitors would see broken images. This happens when building from a database without a files domain. The build says what to do: set a files domain, give `--public-url`, build with `--url`, or copy the files.
- **`"files": "copy"` in `site.json`** copies the files that pages use into the output instead, with a name that changes when the file does. Then the website works without powcket, also when its CMS only runs on your own computer. Files over 25 MB get a warning, because Cloudflare Pages refuses them.
- What is in `site/public` is always part of the website.
- `/about` is written as `about/index.html`, which every static host serves without extra settings.
- It writes to a temporary folder and replaces the output only when everything worked. It refuses to replace a folder that isn't empty and that it didn't make.
- Every mistake it finds is listed at once, not only the first:

```
site/pages/news/[slug].html:8:24  "news" has no field "sumary". Did you mean "summary"?
site/components/news-card.html:3:5  <news-card> needs a closing tag. HTML has no <news-card />.
```

Three things HTML parsers silently change are errors, because the result isn't what was written: `<news-card />`, which swallows everything after it; a component directly inside `<table>` or `<tr>`, which moves out of the table; and a block element inside `<p>`, which splits it. I tried all three with parse5. It only reports the first, so the build finds the other two by comparing positions in the file. For tables, `<tr pw-each="...">` works.

## `powcket dev`

With a `site/` folder, `dev` also serves the website, on the next port: the admin at `http://127.0.0.1:4400`, and the website at `http://localhost:4401`.

- It draws a page when it is asked for one, with published content. Saving a file in `site/`, or publishing, reloads the page.
- A mistake shows on the page, with its file and line, and in the terminal. The rest of the website keeps working.
- **Preview in the editor works:** if no website address is set under Settings, `dev` uses this one. The page gets the preview key, draws drafts, and refreshes after each save. A missing value draws nothing instead of failing.
- **Two names on purpose.** Browsers share cookies between ports of one name, so on one name the website's scripts would be on the same site as the admin. If someone opens the admin on `localhost`, the website is offered on `127.0.0.1`.
- The scripts that reload and preview are added by `dev` only. They are never in a build.

## Safety

- Everything from content is escaped for where it goes: text, attribute, address, JSON or CSS.
- An address from content that isn't a web address, an email address or a path on the website, such as `javascript:`, is left out with a warning. It's the SDK's rule, `isAllowedLink`.
- Content can't be placed in `onclick` and the like, in `srcdoc`, or in the text of a script. The build says to use `pw-json`.
- The build only asks for published content, and has no option for drafts.
- What a developer writes in `site/` is trusted, as any code is. From stage 2 on, only owners can change it.

## How it is built

In `packages/server/src/site`, with parts that can be tested alone:

| Part | Does |
|---|---|
| `read` | Reads `site/` into parsed files, with the position of everything |
| `check` | Checks files against the schema, and works out which content each page needs |
| `render` | Turns a page and its content into HTML. Knows nothing of files or databases |
| `source` | Gets content and files from the store, or from a server with `--url` |
| `seo` | Head tags, structured data, sitemap, robots and warnings |
| `build`, `serve` | Write the output, or answer requests in `dev` |

- The parser is `parse5`, which is plain JavaScript and adds about 0.9 MB with its one dependency. The install is 16.2 MB of a budget of 20.2 MB. It is loaded only when there is a `site/` folder, so start time and idle memory stay the same for everyone else.
- The output is the developer's own HTML, CSS and JavaScript. No powcket code is in it, so the AGPL doesn't reach it. The docs say so.
- Content is read 500 entries at a time, and each distinct list once per build, however many pages show it.

**Tests:** each part by itself. A website in `examples/simple-site` covers pages per entry, components, blocks, a CDN script and SEO, and is built from SQLite, from PostgreSQL and with `--url`, with the same result, and once with copied files. A browser test edits a draft in the admin and sees it in the preview, and checks that a script on the website can't read from or write to the admin. `scripts/smoke.ts` builds it from the packed tarballs.

**Speed:** 500 pages from SQLite in under 5 seconds on the computer in `docs/measurements.md`, with linked files. It's a target to measure, not a promise.

**Docs:** a new guide, `docs/website.md`, a choice between "website included" and "headless" in the README, and building on Cloudflare Pages and Firebase by hand.

## Stages 2 to 4, in outline

Only enough to check that stage 1 fits them.

**Stage 2, the visual builder**

```
┌ Website ─────────────────────────────────────────── Undo  Save changes ┐
│ Pages          │                                 │ news-card           │
│   Home         │   ┌─────────────────────────┐   │ Class  .news-card + │
│   About        │   │  A heading from content │   │  Layout   flex  ▾   │
│   News         │   │  [card]  [card]  [card] │   │  Spacing  16   24   │
│   News/[slug]  │   └─────────────────────────┘   │  Colour   --accent  │
│ Layers         │                                 │ Content             │
│   section.hero │   Desktop  Tablet  Phone        │  Title ← news.title │
│     h1         │                                 │ Scripts             │
│ + Add: div, text, image, link, list, component … │                     │
└────────────────────────────────────────────────────────────────────────┘
```

- It changes only the part of the file that was edited, using the positions from the parser, so the rest keeps its spacing and comments. Offsets hold with Windows line endings, which I tried. CSS needs the same, and a small experiment should come first, because this is the riskiest part of the whole plan.
- A style change edits a class, never a `style` attribute.
- The canvas and the production preview run in a frame with an origin of its own, so the website's scripts can't reach the admin or its login.
- Who can use it and how it's saved follow content types: owners only, files in dev, and in production locked until an owner unlocks it, with `powcket pull` bringing the edits back to the files.
- The look is for you to choose, from mockups, when we design it.

**Stage 3, publishing:** Cloudflare Pages and Firebase Hosting first, through their APIs. One button, and an option to publish by itself after content goes live, which includes scheduled releases. Each publish is kept in a list with its result.

**Stage 4, custom domains:** for a connected host, powcket asks the host to add the domain and shows the DNS records to set. Without a host, powcket serves the website itself on a second domain behind your proxy, with the check that the files domain already has. HTTPS stays the proxy's work.

## Calls to check

1. **`{homePage.heading}` instead of `pw-text="homePage.heading"`**, which I showed you earlier. It's one rule for text and attributes, it can mix with other text, and `previewUrl` already works like this.
2. **Files are linked to powcket, not copied.** Your change. I had proposed copying. `tmrnd-site` needs `"files": "copy"` until its powcket is online.
3. **No bundler, TypeScript or npm packages.** People who want those go headless.
4. **No `llms.txt`**, for the reason above.
5. **In stage 1, drafts can only be previewed in `powcket dev`.** Until stage 2, editors of a live powcket see changes on the website after publishing.
6. **Long lists aren't split over pages yet.** For the insights of `tmrnd-site`, that would be the first thing to add.
