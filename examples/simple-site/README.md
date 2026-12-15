# Lantern & Co, an example website made with powcket

A small company website that powcket builds itself: no framework, and no second repository. Its pages are HTML files
in `site/`, filled with the content you edit in powcket. It shows how to:

- fill the home page from a singleton (`site/pages/index.html`),
- make a page for each news entry, with the old address of one article sending people to the new one
  (`site/pages/news/[slug].html`),
- build a page from blocks, with a component for each kind of block (`site/pages/[slug].html`,
  `site/components/blocks/`),
- use one card component in several places (`site/components/news-card.html`),
- add a script of your own (`site/scripts/menu.js`) and a library from a CDN, with `integrity`
  (`site/layouts/main.html`),
- describe the company to search engines with linked data (`site/layouts/main.html`).

## Run it

You need Node 24 or newer.

**1. Start powcket** in this folder:

```
npx powcket dev
```

(In a clone of this repository, powcket runs from source, so use `node ../../packages/server/src/bin.ts dev` instead,
and the same for the other `npx powcket` commands.)

The first time, it prints a link to create the owner account. It also prints the address of the website, such as
http://localhost:4401. The website is served at the other name of this computer than the admin
(`localhost` instead of `127.0.0.1`), so the two never share cookies.

**2. Fill it with example content.** Make a token with the `write` scope under Settings, then Tokens, and run:

```
POWCKET_URL=http://127.0.0.1:4400 POWCKET_TOKEN=<the token> pnpm seed
```

Open the website. Pages reload when you save a file in `site/` and when you publish in powcket. In the editor, the
preview shows drafts on the website before they are published.

**3. Build it** for any static host:

```
npx powcket build
```

This writes the website to `dist`. Put that folder on Cloudflare Pages, Netlify, GitHub Pages or any web server.
On a host's build server, build from your running powcket instead, with a token that can read:
`POWCKET_TOKEN=<a read token> npx powcket build --url https://cms.example.com`.

Change `url` in `site/site.json` to your website's address first: search engines need it.

The guide to all of it is [docs/website.md](../../docs/website.md).

## License

MIT, like the SDK and the schema package. powcket itself is AGPL, and this website doesn't include any of it.
