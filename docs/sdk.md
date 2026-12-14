# The SDK

`@powcket/sdk` is a typed client for your website and your scripts. It has no dependencies besides `@powcket/schema`, and
it uses the `fetch` that Node and browsers already have.

```
npm install @powcket/sdk @powcket/schema
```

`@powcket/schema` gives your schema file its `defineSchema` function, and the types of what you read.

| Import | What it has |
|---|---|
| `@powcket/sdk` | `createClient`, `PowcketError` and the types of queries |
| `@powcket/sdk/react` | `<Blocks>`, to draw a blocks field with your own components, and `<RichText>` |
| `@powcket/sdk/richtext` | `toHTML`, which turns a rich text field into safe HTML, and `isAllowedLink` |
| `@powcket/sdk/preview` | `previewKey` and `onPreviewChange`, see [Preview](preview.md) |
| `@powcket/sdk/webhooks` | `readWebhook`, see [Webhooks](webhooks.md) |

## A typed client

Export the schema's type from `powcket.schema.ts` (the file `powcket dev` creates already does), and give it to
`createClient`. Every collection, field and filter is then checked by TypeScript:

```ts
import { createClient } from "@powcket/sdk"
import type { Schema } from "./powcket.schema.ts"

const cms = createClient<Schema>({ url: "http://127.0.0.1:4400", token: process.env.POWCKET_TOKEN })

const posts = await cms.posts.find({ where: { title: { contains: "menu" } }, orderBy: { title: "asc" }, limit: 10 })
```

A collection is a property of the client, and so is a singleton, with its own methods. `token` is an API token, see
[Accounts and tokens](accounts.md#tokens-for-websites-and-scripts). Keep it on your server. If your website is in
another repo than the schema file, `powcket types --url <address>` writes the schema there.

The options of `createClient` are `url`, `token`, `preview` (see [Preview](preview.md)) and `fetch`, which replaces the
global `fetch`, for example to set caching options.

## Reading

A collection has these methods:

| Method | Returns |
|---|---|
| `find(query?)` | A list of entries |
| `findOne(query?)` | The first entry that matches, or `null` |
| `count({ where?, stage? })` | How many entries match |

A singleton has `get(query?)`, which returns the entry, or `null` if nothing has been published.

A query can have:

| Option | What it does |
|---|---|
| `where` | Filters, described below |
| `include` | Replaces references with the content they point to, see below |
| `orderBy` | `{ title: "asc" }`, or a list of them to break ties. `id`, `createdAt`, `updatedAt` and `publishedAt` also work |
| `limit`, `offset` | A page of the result. `limit` is from 1 to 500, and 50 if you don't say |
| `stage` | `"published"` (the default) or `"draft"`. Drafts need a `drafts` or `write` token |

### Filters

`where` takes field names. A plain value means equals. For more, use an object with the operators that fit the type of
the field:

| Operators | For |
|---|---|
| `eq`, `ne`, `isNull` | Text, slugs, selects, numbers, booleans and dates |
| `in`, `notIn`, `gt`, `gte`, `lt`, `lte` | Text, slugs, selects, numbers and dates |
| `contains`, `startsWith` | Text, slugs and selects. They ignore the case of A to Z |
| `isNull` | Files, rich text, JSON and blocks |

Every entry can also be filtered by `id`, `createdAt`, `updatedAt` and `publishedAt`.

`AND`, `OR` and `NOT` combine filters:

```ts
await cms.whitepapers.find({
  where: { OR: [{ category: "Guide" }, { publishedAt: { gte: "2026-01-01" } }], NOT: { slug: { isNull: true } } },
})
```

A relation field filters by the id of the entry it points to, or by a filter on that entry:
`where: { author: { name: "Ann" } }`.

### Relations and files

A relation or media field holds only an id until you ask for more with `include`:

```ts
const posts = await cms.posts.find({ include: { author: true, cover: true } })
posts[0]?.author?.name // the author's content, not an id
posts[0]?.cover?.url // a file has a url, alt, width and height

// Two levels: each post's author, and the author's picture.
await cms.posts.find({ include: { author: { include: { picture: true } } } })
```

An included file or relation can always be `null`, even if the field is required, because what it pointed to may have
been deleted. See [Files](files.md#on-your-website).

### Types

What `find` returns follows the schema and the query: a field that is `required` is never `null` in published content,
and an included relation has the type of the entry it points to. In drafts, any field can be missing. Types can't know
about a field you made required after entries were published, see [The schema file](schema.md#what-happens-to-your-content).
`Entry`, `EntryInput` and `MediaFile` are exported from `@powcket/schema`, for your own functions.

### See what a type sends

The admin shows the response for your own content. Open a collection and choose **API**, or open an entry or a singleton
and choose **API response** under its details. The page has:

- **The real response** for one entry, as JSON,
- **the request,** as SDK code and as a `curl` command, ready to copy,
- **every field,** with its type and whether it can be `null`, and the fields of each block.

Switch between published content and drafts, and include files and linked entries, to see how the response changes.

### Without the SDK

The SDK sends plain HTTP requests, so any language can read content. Send the token in the `Authorization` header, and
a query with the options above as JSON in `q`:

```
curl -G "http://127.0.0.1:4400/api/content/posts" \
  -H "Authorization: Bearer $POWCKET_TOKEN" \
  --data-urlencode 'q={"where":{"slug":"menu"},"include":{"cover":true},"limit":1}'
```

| Request | Answers with |
|---|---|
| `GET /api/content/<collection>` | A list of entries |
| `GET /api/content/<collection>/count` | How many entries match |
| `GET /api/singletons/<singleton>` | The entry, or `null` if nothing has been published |

The content is in `data`. Without `q` you get up to 50 published entries. Options outside `q`, such as `?limit=1`, do
nothing. For a query too long for an address, `POST` it as JSON to `/api/content/<collection>/query` or
`/api/content/<collection>/query/count`.

## Writing

A token with the `write` scope can change content. New entries are drafts, and websites don't see them until you
publish them:

```ts
const post = await cms.posts.create({ title: "Our spring menu" })
await cms.posts.update(post.id, { title: "Our new spring menu" })
await cms.posts.publish(post.id)
await cms.posts.unpublish(post.id)
await cms.posts.delete(post.id) // the draft and the published version
```

A singleton has `update(data)`, `publish()` and `unpublish()`.

`update` and `publish` take `{ version }`, the version of the draft you based your change on. If someone saved since, the
call fails with the code `stale`, and nothing is overwritten. The admin uses the same rule, see
[Editing content](editing.md#when-two-people-edit-the-same-entry).

### Errors

An answer that isn't a success throws a `PowcketError`, with the HTTP `status`, a `code` such as `invalid`, `conflict`,
`stale` or `not_found`, and `issues`, which say what is wrong field by field:

```ts
import { PowcketError } from "@powcket/sdk"

try {
  await cms.posts.create({ title: "" })
} catch (error) {
  if (error instanceof PowcketError && error.code === "invalid") console.log(error.issues) // [{ path, message }]
  else throw error
}
```

A network failure throws the error `fetch` throws.

## Blocks

A `blocks` field holds a list of blocks that an editor puts in any order, such as a hero, a quote and a call to action.
Each block type is defined in the schema file, and the field says which ones it allows:

```ts
export const schema = defineSchema({
  collections: {
    pages: {
      fields: {
        title: { type: "text", required: true },
        slug: { type: "slug", from: "title" },
        body: { type: "blocks", allow: ["hero", "quote"] },
      },
    },
  },
  blocks: {
    hero: { fields: { heading: { type: "text", required: true } } },
    quote: { fields: { text: { type: "text", required: true } } },
  },
})
```

Reading the field gives a list of objects that have an `id`, a `type` and that block's fields. Add `include: { body: true }`
to also get the files and relations inside the blocks.

`<Blocks>` from `@powcket/sdk/react` draws that list, with a component of your own for each type:

```tsx
import { Blocks } from "@powcket/sdk/react"

export default async function Page() {
  const page = await cms.pages.findOne({ where: { slug: "home" }, include: { body: true } })
  if (!page) return <p>Nothing here yet.</p>
  return (
    <Blocks
      value={page.body}
      components={{
        hero: ({ heading }) => <h1>{heading}</h1>,
        quote: ({ text }) => <blockquote>{text}</blockquote>,
      }}
    />
  )
}
```

- **Each component gets the block's fields as props,** typed from the schema.
- **`components` needs one component for each type the field allows.** TypeScript fails if one is missing, so adding a
  block type to the schema shows you where the website needs a component. The type `BlockComponents` from the same
  import describes the object, if you want to keep it in a file of its own.
- **Empty is fine.** A `null` or `undefined` value, as an optional field or a draft can have, draws nothing.
- **A block type the website doesn't know is skipped,** so a block that an editor adds before you deploy doesn't break
  the page. Outside production it also warns in the console.
- **It has no hooks,** so it works in React Server Components and in client components. React 19 or newer is an
  optional peer dependency: you only need it for `@powcket/sdk/react`.

A block's component may fetch content too, such as a "latest news" block that has a `limit` field and reads the news
itself. The example website does that.

### Rich text

A `richtext` field holds the document that the admin's editor writes. `toHTML` from `@powcket/sdk/richtext` turns it
into HTML for any website, and `<RichText>` from `@powcket/sdk/react` draws it as React elements:

```ts
import { toHTML } from "@powcket/sdk/richtext"

const html = toHTML(post.body) // "<h2>Opening hours</h2><p>We open at <strong>nine</strong>.</p>"
```

```tsx
import { RichText } from "@powcket/sdk/react"

<article className="prose">
  <RichText value={post.body} />
</article>
```

Both follow the same rules:

- **It draws what the editor writes:** paragraphs, headings 2 and 3, bold, italic, links, bullet and numbered lists,
  quotes and line breaks. A node or mark it doesn't know keeps its text, so content from a newer editor still shows.
- **Text is escaped,** so it is never read as HTML. You can put the result of `toHTML` into a page as it is.
- **Links go only to web addresses, email addresses (`mailto:`) and paths on your site** starting with `/`, the same
  addresses the editor allows. Any other link keeps only its text. Links get `rel="noopener noreferrer nofollow"`.
  `isAllowedLink(address)` tells you whether an address passes, for your own links such as a button's. It checks
  where a link goes, not how it is written: still put the address into the page through your framework, or escape it.
- **Empty is nothing:** `null` or `undefined` gives `""`, or nothing in React.
- **Tags have no classes.** Style them through the element around them, as with `prose` above.

## An example

[`examples/next-site`](../examples/next-site) is a Next.js website that reads published content, draws blocks, refreshes
its pages from webhooks and shows drafts in preview.
