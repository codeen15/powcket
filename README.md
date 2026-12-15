<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/brand/icon-white.svg">
  <img src="docs/brand/icon-cobalt.svg" alt="" width="56" height="56">
</picture>

# powcket

A small, self-hosted headless CMS with a fully typed SDK. You describe your content in a TypeScript file, editors write
it in an admin that runs inside the server, and your website reads it with types that match.

Use it headless, with any framework, or let powcket build the website too: pages in HTML next to the schema file,
in one repository, written out as a static website for any host. See [The website builder](docs/website.md).

It needs Node 24 or newer and nothing else: no Docker, no Redis, no database server (SQLite is built in, and
PostgreSQL works too).

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="apps/admin/e2e/screenshots/editor-dark.png">
  <img src="apps/admin/e2e/screenshots/editor-light.png" alt="The entry editor in the admin, with fields for title, slug, category, body and cover, and Preview and Publish changes buttons">
</picture>

## Start in 60 seconds

In an empty folder:

```
npx powcket dev
```

powcket creates `powcket.schema.ts`, starts at http://127.0.0.1:4400 and prints a link to create the owner account.
Add a collection to the file and save. The database follows:

```ts
export const schema = defineSchema({
  collections: {
    posts: {
      fields: {
        title: { type: "text", required: true },
      },
    },
  },
})
```

Then write and publish an entry in the admin at `/admin`, make a token with `npx powcket token create website`, and read
the content with the SDK:

```ts
import { createClient } from "@powcket/sdk"
import type { Schema } from "./powcket.schema.ts"

const cms = createClient<Schema>({ url: "http://127.0.0.1:4400", token: process.env.POWCKET_TOKEN })
const posts = await cms.posts.find() // typed from your schema
```

[Getting started](docs/getting-started.md) walks through every step.

## Documentation

- [Getting started](docs/getting-started.md): from an empty folder to typed content.
- [The schema file](docs/schema.md) and [changing content types](docs/content-types.md) in the admin.
- [Editing content](docs/editing.md), with drafts, publishing and two people editing at once.
- [Files](docs/files.md): images, videos and documents, on disk or in S3, with a domain of their own.
- [The SDK](docs/sdk.md): filters, relations, and `<Blocks>` for React.
- [The website builder](docs/website.md): pages in HTML, built into a static website with SEO included.
- [Preview](docs/preview.md): drafts on your own website, inside the editor.
- [Webhooks](docs/webhooks.md): refresh your website when content goes live.
- [Accounts and tokens](docs/accounts.md), [hosting](docs/hosting.md) and [upgrading](docs/upgrading.md).

The [changelog](CHANGELOG.md) lists what each version changed, and [measurements](docs/measurements.md) tracks how
small and quick powcket is.

## Example websites

[`examples/next-site`](examples/next-site) is a Next.js website with news, whitepapers and a home page built from
blocks. It reads published content, refreshes its pages from webhooks, and shows drafts in the editor's preview.

[`examples/simple-site`](examples/simple-site) is made with the website builder: HTML pages, one stylesheet, a script
of its own and a library from a CDN, built by powcket itself.

## Packages

| Package | What it is | Licence |
|---|---|---|
| [`powcket`](packages/server) | The server, the command line and the admin | AGPL-3.0 |
| [`@powcket/sdk`](packages/sdk) | The typed client, `<Blocks>`, preview and webhook helpers | MIT |
| [`@powcket/schema`](packages/schema) | The schema format and its types | MIT |

All three share one version.

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md).

## Licence

The server and admin are licensed under [AGPL-3.0](LICENSE). The packages you import into your own projects,
`@powcket/sdk` and `@powcket/schema`, and the example websites are MIT licensed. A website made with the website
builder contains no code of powcket's.
