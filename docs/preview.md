# Preview

Preview shows drafts on your own website, inside the editor. It takes three steps.

**1. Say which page shows an entry.** In the schema file, or under Content types in the Preview page box:

```ts
news: { previewUrl: "/news/{slug}", fields: { ... } },
settings: { previewUrl: "/", fields: { ... } }, // a singleton
```

`{id}` and the names of text, slug, select, number and date fields are filled in. For a collection that is on another
website, write the complete address.

**2. Say where your website runs,** under Settings, then Preview. Each powcket has its own, so the one on your computer
can use `http://localhost:3000` while the live one uses the real address.

**3. Let the website read drafts.** powcket adds a key to the page's address. Pass it to the client, and the same
queries give drafts instead of published content. Without a key, nothing changes.

A website with a server, here one that uses standard requests and responses:

```ts
import { createClient } from "@powcket/sdk"
import { previewKey } from "@powcket/sdk/preview"

export async function newsPage(request: Request, slug: string): Promise<Response> {
  const preview = previewKey(request.url)
  const cms = createClient<Schema>({ url: "https://cms.example.com", token: process.env.POWCKET_TOKEN!, preview })
  const entry = await cms.news.findOne({ where: { slug } })
  if (!entry) return new Response("Not found", { status: 404 })
  return new Response(render(entry), {
    headers: { "content-type": "text/html", "cache-control": preview ? "no-store" : "public, max-age=60" },
  })
}
```

And in the browser, on the pages that can be previewed:

```ts
import { onPreviewChange } from "@powcket/sdk/preview"

onPreviewChange("https://cms.example.com") // loads the page again after each save, and keeps its place
```

Without `onPreviewChange` the preview works too, but jumps back to the top after each save. It does nothing for your
visitors, because it only listens to powcket, and only inside its preview.

## A static website

With [the website builder](website.md), preview works without any of this: `powcket dev` shows drafts on the
website it serves. What follows is for a static website you build yourself.

A static website has no page yet for an entry that was never published. Add one page that draws an entry in the
browser, and use it as the preview page: `previewUrl: "/preview?slug={slug}"`. With a function as its second argument,
`onPreviewChange` hands over a new key instead of loading the page again:

```ts
import { createClient } from "@powcket/sdk"
import { onPreviewChange, previewKey } from "@powcket/sdk/preview"

const url = "https://cms.example.com"

async function draw(preview: string | undefined) {
  if (!preview) return // only for the preview
  const cms = createClient<Schema>({ url, preview })
  const slug = new URLSearchParams(location.search).get("slug")
  if (!slug) return
  const entry = await cms.news.findOne({ where: { slug } })
  document.querySelector("main")!.innerHTML = entry ? render(entry) : "Not found"
}

draw(previewKey(location.href))
onPreviewChange(url, draw)
```

## Good to know

- **The website has to allow being shown in the admin.** If the preview stays empty, look for a `X-Frame-Options` header
  and remove it, or for `frame-ancestors` in `Content-Security-Policy`, and add the address of your admin there.
- **Never cache a page that has a key,** in a CDN or in your framework. Otherwise visitors could get to see drafts.
- **A key can read all content, drafts too, for one hour.** It can't change anything, and it stops working when the
  person who opened the preview is removed. It is part of the address, so it can end up in your website's logs, in its
  analytics, and in a link that someone copies.
- **Preview shows every draft,** also those of other entries. Links on the page lead to the published pages.
- **Values can be missing.** A draft may not have everything that is required yet, although the types say it does. A
  page that can't do without a title fails in the preview until there is one.
