# The website builder

powcket can build your website itself. Its pages are HTML files in a `site` folder next to `powcket.schema.ts`, and
`powcket build` fills them with published content and writes a static website that any host can serve. You keep one
repository, and there is no framework to learn: classes, scripts and libraries from a CDN work as they do in any HTML
page.

**When to use it, and when to go headless.** The website builder fits company websites, blogs, documentation and
landing pages: pages that are the same for every visitor. If your website needs code on a server, such as accounts,
a shop or search over your content, build it with a framework and read the content with [the SDK](sdk.md). Both can
use the same powcket, and you can move from one to the other at any time: the content doesn't change.

[`examples/simple-site`](../examples/simple-site) is a whole website made this way.

## Start

```
npx powcket site init
npx powcket dev
```

`site init` makes a small website to start from. `dev` serves it next to the admin, and prints its address:

```
powcket is running at http://127.0.0.1:4400
  ...
  Website   http://localhost:4401
```

The website has the other name of your computer (`localhost` instead of `127.0.0.1`), so it never shares cookies
with the admin. Pages reload by themselves when you save a file in `site/`, when content is published, and when the
content types change. A mistake shows on the page, with its file, line and column, until you fix it.

## The folder

```
site/
  site.json                   the website's name and address
  styles.css                  the website's classes
  layouts/main.html           what is around every page
  pages/index.html            /
  pages/about.html            /about
  pages/news/index.html       /news
  pages/news/[slug].html      /news/<slug>, one page for each news entry
  pages/404.html              for addresses that don't exist
  components/news-card.html   <news-card>, used in pages
  components/blocks/hero.html how a "hero" block looks
  scripts/menu.js             /scripts/menu.js
  public/favicon.svg          /favicon.svg, copied as it is
```

`site.json`:

```json
{ "name": "Lantern & Co", "url": "https://www.example.com", "language": "en", "timezone": "Asia/Kuala_Lumpur" }
```

- `name` is the website's name, used where a page has no title of its own.
- `url` is the live address. Search engines need complete addresses, so `powcket build` refuses to run without it.
- `language` goes in `<html lang>`, and decides how dates are written. `timezone` decides which day a moment falls on.
- `image` is a file in `public` that is shown when a page is shared and has no image of its own.
- `"index": false` keeps the whole website out of search engines, such as for a test version.
- `"files": "copy"` copies images and documents into the website. See [Files](#files).

## Pages

```html
<pw-page title="{post.title}" description="{post.summary}" image="{post.cover}" type="article" each="post in news">
  <article>
    <h1>{post.title}</h1>
    <p>{post.date | long}</p>
    <img src="{post.cover}">
    <div class="prose">{post.body}</div>
  </article>
</pw-page>
```

A page file holds one `<pw-page>`, and its place in `pages/` is its address. powcket writes the doctype, the head with
the title, the description and the tags for search engines, and the link to `styles.css`. What you write is the body.

**One page per entry:** a file named `[slug].html` makes a page for each entry of the collection in `each`. The name
between the brackets is a `slug` field, or `id`. An entry without a slug gets no page, and the build says how many.
`pw-where` on `<pw-page>` leaves entries out, with a filter like the one on lists below.

`<pw-page>` takes:

| Attribute | What it is |
|---|---|
| `title`, `description` | For the browser tab, search engines and sharing. Without a title, the website's name is used |
| `image` | The picture when the page is shared: a file from content, or the name of one in `public` |
| `type="article"` | Adds structured data for an article, with its published and changed dates |
| `date` | The date an article was published, when it isn't the day it went live in powcket |
| `layout` | Another file in `layouts/`. Without it, `main` is used if it exists. `layout="none"` uses none |
| `redirect-from` | An old address that sends people here. See [Old addresses](#old-addresses) |
| `noindex` | Keeps the page out of search engines and the sitemap |

**Layouts** are the body of a page around `<pw-slot></pw-slot>`, which is where the page goes.

**`<pw-head>`**, at the top of a page, layout or component, adds to the head: fonts, a stylesheet from a CDN,
analytics. What is there twice is written once. The title is set on `<pw-page>`, not here.

**Comments** in your HTML are left out of the website.

## Content in a page

A path between braces shows a value: `{post.title}`. It works in text and in attributes. To write a brace itself,
write `\{`.

| The field | In a page |
|---|---|
| Text, number, select, slug | As text. `<b>` in content shows as `<b>`, never as bold |
| Date | Written for people, in the website's language and time zone: `{post.date}` is "Dec 15, 2026" in English. `{post.date \| short}`, `medium`, `long`, `year` and `iso` choose another form. `iso` is for `<time datetime>` |
| Formatted text | As HTML, with its paragraphs, lists and links. It can't be inside `<p>`, a heading, `<a>` or `<span>`, because it holds paragraphs: use a `<div>` |
| Media | Its address, in `src` or `href`. `<img src="{post.cover}">` also gets the file's alt text, width and height, and there is no image at all when there is no file. `{post.cover.name}` and `{post.cover.size}` work too |
| Yes or no | In `pw-if` |
| Relation | Its fields: `{post.author.name}`. A relation with many is a list |
| Blocks | A list, or `<pw-blocks>` |
| JSON | In a script, with `pw-json` |
| Every entry | `id`, `createdAt`, `updatedAt` and `publishedAt` |

`{site.name}` and `{site.url}` come from `site.json`. A singleton is used by its name: `{home.heading}`.

**In addresses**, what comes from content is encoded: `href="/news/{post.slug}"` works for any slug. An address in
content that isn't a web address, an email address or a path on the website, such as `javascript:`, is left out,
and the build warns about it.

**Mistakes are found before anything is built.** A field that doesn't exist, a list used as text, a component that
isn't there: every mistake is listed at once, with its place, and often with what you probably meant:

```
site/pages/news/[slug].html:8:24  "news" has no field "sumary". Did you mean "summary"?
```

## Lists and conditions

```html
<ul>
  <li pw-each="post in news" pw-where='{ "category": "Guide" }' pw-sort="-date, title" pw-limit="3">
    <a href="/news/{post.slug}">{post.title}</a>
  </li>
</ul>
```

`pw-each="post in news"` repeats the element for each published entry of a collection, for each entry of a relation
with many (`tag in post.tags`) or for each block (`block in page.body`). With a collection, these choose which and in
what order:

- `pw-where` is a filter, in JSON, as in [the API](sdk.md). Its values can be paths:
  `pw-where='{ "author": "{post.author.id}" }'`. A field that doesn't exist, or a filter that doesn't fit its type,
  is a mistake you see before building.
  A relation with many filters on the entries it points to: on a page for each category,
  `pw-where='{ "categories": { "id": "{category.id}" } }'` lists the posts in that category.
- `pw-sort` lists fields, with a `-` for newest or largest first.
- `pw-limit` and `pw-offset` take a number.

`pw-if="post.cover"` shows the element only when there is a value: text that isn't empty, a file, an entry, a list
with something in it, or yes. `pw-unless` is the opposite. `pw-if="post.category == Guide"` compares, and a choice
that the select field doesn't have is a mistake.

HTML moves some elements before powcket sees them, so these are mistakes, not surprises:

- `<news-card />`: HTML has no self-closing elements of its own, so write `<news-card></news-card>`.
- A component or text directly inside `<table>` or `<tr>`: HTML moves it out of the table. Repeat a `<tr>` instead.
- A `<div>` inside a `<p>`: HTML ends the paragraph before it.

## Components

A component is a piece of a page you use more than once, in `components/`, with a hyphen in its name:

```html
<!-- components/news-card.html -->
<pw-component post="news" featured="boolean">
  <article class="card">
    <h3><a href="/news/{post.slug}">{post.title}</a></h3>
    <p pw-if="featured">Featured</p>
    <pw-slot></pw-slot>
  </article>
</pw-component>
```

The attributes of `<pw-component>` are what it takes, with their type: a collection, or `text`, `number`, `boolean`,
`date`, `media` or `richtext`. In a page:

```html
<news-card pw-each="post in news" post="{post}" featured class="wide">Read more</news-card>
```

- An entry is passed as a path. Text can mix text and paths: `heading="News: {post.title}"`. A yes is the name alone.
- `class` is added to the component's outer element.
- What is between the tags goes where `<pw-slot>` is. What is inside `<pw-slot>` shows when nothing was given.
- A component can use other components, but not itself.

## Blocks

For each block type, a component in `components/blocks/` with the type's name draws it. It takes `block`:

```html
<!-- components/blocks/hero.html -->
<pw-component>
  <section class="hero">
    <h1>{block.heading}</h1>
    <img src="{block.image}">
  </section>
</pw-component>
```

`<pw-blocks of="page.body"></pw-blocks>` draws a blocks field, each block with its component. A block type that the
field allows and that has no component is a mistake.

## Styles

`styles.css` is the website's stylesheet, on every page, as you wrote it. There are no other styles and no hidden CSS,
so classes are all there is. The starter keeps colours, fonts and spacing as variables in `:root`, so the look of the
whole website changes from one place. Other stylesheets go in `public` or come from a CDN, through `<pw-head>`.

## Scripts and libraries

Your own scripts go in `scripts/`, and are linked as `/scripts/menu.js`. A library from a CDN is linked in
`<pw-head>`, with `integrity`, so that a changed file on the CDN doesn't run on your website:

```html
<pw-head>
  <script src="https://cdn.jsdelivr.net/npm/dayjs@1.11.13/dayjs.min.js"
    integrity="sha384-DpVxUeeBWjUvUV1czyIHJAjh+jYUZFu2lLakbdua5vbwOrBGi1UgaKCHjTC+x3Ky" crossorigin="anonymous" defer></script>
  <script src="/scripts/dates.js" defer></script>
</pw-head>
```

A script that is in a page several times, such as through a component, is written once.

**Content for a script** comes in as JSON:

```html
<script type="application/json" id="jobs" pw-json="jobs" pw-sort="title"></script>
<script>
  const jobs = JSON.parse(document.getElementById("jobs").textContent)
</script>
```

`pw-json` takes a collection, with the same options as a list, or a path such as `pw-json="post"`. Files come with
their address, and relations as their id. **Every field of those entries is in the page,** where anyone can read it,
also the fields the page doesn't show. Paths in `onclick` and other script attributes, and in a `javascript:` address, are a mistake: use `pw-json`.

## SEO and AI answers

Without asking, every page has:

- its title and description, the canonical address, and the tags for sharing (Open Graph and Twitter cards), with
  the page's image or the one from `site.json`,
- structured data: an `Article` for `type="article"`, with its headline, image, and published and changed dates, and a
  `WebSite` on the home page.

The website gets `sitemap.xml`, with the date each entry changed, and `robots.txt`, unless `public` has its own.

Other structured data is a `<script type="application/ld+json">`, in which paths work as values. A path alone keeps
its type, and a value that is empty is left out. Data about your organisation goes in the layout.

For AI answers, what counts is the same as for search engines: complete HTML without JavaScript, clear headings,
structured data and correct dates. powcket writes no `llms.txt`, because AI search doesn't need one. A hand-written one
can go in `public`.

The build **warns** about a page without a title or description, two pages with the same title, a page without an
`<h1>` or with more than one, an image without alt text, and a link to a page of this website that doesn't exist.
`powcket build --strict` makes warnings fail the build, for CI.

## Old addresses

`redirect-from="{post.oldAddress}"` writes a page at the old address that sends people and search engines on to the
new one, on any host. It must start with `/`, and can't be the address of another page. It can be
copied from the browser as it is, with its `%` codes. Use it when you move a
website to powcket and want its old links to keep working. (`powcket dev` doesn't serve these pages. Look for them in
the built website.)

## Files

**Images and documents are linked** by default: they keep the address powcket gives them, on your
[files domain](files.md#a-domain-for-files) if you have one, or else on powcket's own address. These addresses never
change, so browsers keep files for a year, large videos work, and a file you delete is gone at once.

That means visitors load files from powcket. If powcket is off, pages still load, but their images don't. A link
that only works on your own computer, such as `http://127.0.0.1:4400`, stops the build, with what to do instead.

**`"files": "copy"`** in `site.json` copies the files that pages use into the website, under `/files/`. Then the
website works without powcket, also when powcket only runs on your own computer. Each file is copied once, and a file
over 25 MB gets a warning, because Cloudflare Pages refuses those. SVG, HTML, XML and other files that could run script
stay on powcket, which only lets them be downloaded: a website's host would run them on the website's own address.

## Build

```
powcket build [--out dist] [--strict] [--database <address> [--public-url <address>] | --url <address>]
```

- It reads published content from the database, or with `--url` from a running powcket, with a token that has the
  `read` scope in `POWCKET_TOKEN`. Drafts are never in the website.
- It checks `site/` against the content types of where it reads from, so a page can't use a field that isn't live yet.
- `/about` is written as `about/index.html`, which every host serves without settings.
- It writes the website to a new folder, and replaces `dist` only when everything worked. It never replaces a folder
  that isn't empty and that it didn't make.

The website contains no code of powcket's, only your files and your content, so powcket's licence (AGPL) doesn't
reach it.

### On Cloudflare Pages

Build on Cloudflare from your repository, with content from your running powcket:

1. Make a token with the `read` scope: `npx powcket token create website`.
2. In Cloudflare, under Workers & Pages, create a Pages project from your repository, with:
   - Build command: `npx powcket build --url https://cms.example.com`
   - Build output directory: `dist`
   - Environment variables: `POWCKET_TOKEN` with the token, as a secret, and `NODE_VERSION` with `24`.
3. To rebuild when content is published, open the project's Settings, then Builds, and add a deploy hook. Add its
   address as a [webhook](webhooks.md) in powcket. Each publish then starts a build.

### On Firebase Hosting

Firebase deploys a folder from your computer or from CI. Run `firebase init hosting`, and in `firebase.json` set the
folder powcket writes, and addresses without a slash at the end:

```json
{ "hosting": { "public": "dist", "trailingSlash": false } }
```

To build and deploy from GitHub, `firebase init hosting:github` writes a workflow and a secret for it. Add Node 24 and
the build before its deploy step, with the token as a repository secret:

```yaml
      - uses: actions/setup-node@v7
        with:
          node-version: 24
      - run: npm ci
      - run: npx powcket build --url https://cms.example.com
        env:
          POWCKET_TOKEN: ${{ secrets.POWCKET_TOKEN }}
```

Firebase has no deploy hook that a webhook can call, so add a `schedule` to the workflow's `on:` to rebuild, such as
every hour, or start it by hand when you publish.

## What it doesn't do yet

- There is no visual editor for pages yet. You write HTML, in any editor.
- powcket doesn't publish the website for you: a host builds it, as above.
- Old addresses are pages that send people on, not server redirects (301).
- Images are linked or copied as they are, not resized.
- A list shows every matching entry on one page: there are no numbered pages of a long list.
- Forms, search and anything else that needs a server need code of your own, or a framework and the SDK.
