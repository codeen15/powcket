# @powcket/sdk

The typed client for [powcket](https://github.com/codeen15/powcket), a small, self-hosted headless CMS. It has no
dependencies besides `@powcket/schema`, and uses the `fetch` that Node and browsers have.

```sh
npm install @powcket/sdk @powcket/schema
```

```ts
import { createClient } from "@powcket/sdk"
import type { Schema } from "./powcket.schema.ts"

const cms = createClient<Schema>({ url: "https://cms.example.com", token: process.env.POWCKET_TOKEN })

const posts = await cms.posts.find({
  where: { title: { contains: "menu" } },
  include: { cover: true },
  orderBy: { publishedAt: "desc" },
  limit: 10,
})
```

Collections, fields, filters and the content that `include` brings in are all typed from your schema file.

| Import | What it has |
|---|---|
| `@powcket/sdk` | `createClient`, `PowcketError` and the query types |
| `@powcket/sdk/react` | `<Blocks>`, which draws a blocks field with your own React components, and `<RichText>` (React 19 or newer, optional) |
| `@powcket/sdk/richtext` | `toHTML`, which turns a rich text field into safe HTML for any website, and `isAllowedLink` |
| `@powcket/sdk/preview` | `previewKey` and `onPreviewChange`, to show drafts in powcket's preview |
| `@powcket/sdk/webhooks` | `readWebhook`, which checks and reads a webhook request |

- [The SDK](https://github.com/codeen15/powcket/blob/main/docs/sdk.md): queries, filters, relations, writing, errors, `<Blocks>` and rich text
- [Preview](https://github.com/codeen15/powcket/blob/main/docs/preview.md) and [webhooks](https://github.com/codeen15/powcket/blob/main/docs/webhooks.md)
- [Example website](https://github.com/codeen15/powcket/blob/main/examples/next-site) with Next.js
- [All the docs](https://github.com/codeen15/powcket/blob/main/docs/README.md)

## Licence

MIT. The server, `powcket`, is AGPL-3.0, and this package never imports it.
