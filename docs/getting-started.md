# Getting started

This takes you from an empty folder to a script that reads content from powcket with types. You need Node 24 or newer.
Nothing else: powcket keeps its content in a SQLite file in the folder.

powcket 0.1.0 isn't published yet, so the `npx` and `npm install` commands below don't work until it is. Until then, run
it from a clone: see [CONTRIBUTING.md](../CONTRIBUTING.md#run-it-from-a-clone).

## 1. Start powcket

```
mkdir my-site
cd my-site
npx powcket dev
```

In an empty folder, powcket creates `powcket.schema.ts`, makes a `powcket-data` folder for the database and the files, and
starts at http://127.0.0.1:4400. It prints a link that says "Open this link to create the owner account". Open it and
choose your email, name and password. The link works once.

Leave it running. This is the terminal for powcket, and the next steps use another one.

## 2. Describe your content

Open `powcket.schema.ts` and add a collection:

```ts
import { defineSchema } from "@powcket/schema"

export const schema = defineSchema({
  collections: {
    posts: {
      fields: {
        title: { type: "text", required: true },
        slug: { type: "slug", from: "title" },
        body: { type: "richtext" },
      },
    },
  },
})

export type Schema = typeof schema
```

Save the file. powcket applies it to the database straight away and adds an `id` next to everything you added. Keep those
ids: they are how it recognises a rename. More in [The schema file](schema.md).

Your editor may underline the `@powcket/schema` import until you install it in step 5. powcket doesn't need it, because
it reads the file without running it.

## 3. Write something

Open http://127.0.0.1:4400/admin and log in. Posts is in the list on the left. Choose New entry, write a title and
choose Publish. A new entry is a draft, and your website only sees it once it is published. More in
[Editing content](editing.md).

## 4. Make a token

A website needs a token to read content. In the second terminal, in the same folder:

```
npx powcket token create website
```

It prints the token once, and the command saves nothing for you, so copy it. A token made without `--scope` can only read
published content, which is what a website needs. See [Accounts and tokens](accounts.md).

## 5. Read it with types

Still in the second terminal:

```
npm init -y
npm pkg set type=module
npm install @powcket/sdk @powcket/schema
```

Create `read.ts`:

```ts
import { createClient } from "@powcket/sdk"
import type { Schema } from "./powcket.schema.ts"

const cms = createClient<Schema>({ url: "http://127.0.0.1:4400", token: process.env.POWCKET_TOKEN })

for (const post of await cms.posts.find({ orderBy: { createdAt: "desc" } })) {
  console.log(post.title, post.slug)
}
```

Run it, with the token you copied:

```
POWCKET_TOKEN=<the token> node read.ts
```

On Windows, set the variable first: `$env:POWCKET_TOKEN = "<the token>"` in PowerShell, then `node read.ts`.

Node runs the TypeScript file as it is. To have your editor check it, add TypeScript with `npm install --save-dev
typescript`. The client knows your collections and fields: `cms.posts.find({ where: { titel: "x" } })` is an error, and
`post.title` is a `string`, because the field is required.

## Next

- Use the client in your website: [The SDK](sdk.md), including `<Blocks>` for React.
- Add pictures and files: [Files](files.md).
- Show drafts on your website while editors type: [Preview](preview.md).
- Refresh pages when content changes: [Webhooks](webhooks.md).
- Put powcket on a server: [Hosting](hosting.md).
- See a whole website that does all of this: [`examples/next-site`](../examples/next-site).
