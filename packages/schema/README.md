# @powcket/schema

The schema format, types and validation for [powcket](https://github.com/codeen15/powcket), a small, self-hosted
headless CMS. You use it to write `powcket.schema.ts`, and its types flow into `@powcket/sdk`.

```sh
npm install @powcket/schema
```

```ts
import { defineSchema } from "@powcket/schema"

export const schema = defineSchema({
  collections: {
    posts: {
      fields: {
        title: { type: "text", required: true },
        body: { type: "richtext" },
      },
    },
  },
})

export type Schema = typeof schema
```

`defineSchema` returns what it is given, with its exact type, so that `createClient<Schema>()` from
[`@powcket/sdk`](https://github.com/codeen15/powcket/blob/main/docs/sdk.md) knows every collection and field. The server reads the file without running it, so
keep it to plain values.

- [The schema file](https://github.com/codeen15/powcket/blob/main/docs/schema.md): fields, what happens to content when you change them, and the commands
- [Getting started](https://github.com/codeen15/powcket/blob/main/docs/getting-started.md)
- [All the docs](https://github.com/codeen15/powcket/blob/main/docs/README.md)

## Licence

MIT. The server, `powcket`, is AGPL-3.0, and this package never imports it.
