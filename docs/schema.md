# The schema file

Your content types live in `powcket.schema.ts`. Run `npx powcket dev` in an empty folder and it creates one
for you. Then edit it while the server runs:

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

Each time you save, powcket updates the database and keeps your content. It also writes an `id` next to
everything you add. Those ids are how it recognises a rename, so commit them and don't change them.

The file has to contain plain values: powcket reads it without running it. It may rewrite what's inside
`defineSchema({ ... })`, which removes comments there. Everything outside stays as it is.

| Command | What it does |
|---|---|
| `powcket dev` | Runs the server and applies the schema file whenever you save it |
| `powcket start` | Applies the schema file, then runs the server |
| `powcket check` | Shows what applying the schema file would do, without changing anything. Fails if it would be refused, so it fits in CI |
| `powcket apply` | Applies the schema file |
| `powcket pull` | Adds schema edits made in production to the schema file |
| `powcket types` | Writes the schema of a running server to a file, for a website in another repo |
| `powcket token` | Creates, lists and removes API tokens |
| `powcket invite` | Makes a code that creates an account |

Except for `types`, they use `DATABASE_URL`, or a SQLite file in `./powcket-data` if it isn't set. See
`powcket --help`. Installed in a project, run them with `npx powcket <command>`.

## Field types

| Type | Holds | Options |
|---|---|---|
| `text` | A line of text | `unique` |
| `slug` | A text for addresses, such as `my-first-post` | `from`, the field to make it from |
| `number` | A number | `unique` |
| `richtext` | Formatted text, written in the admin's editor | |
| `boolean` | Yes or no | |
| `date` | A date, with or without a time | |
| `media` | An image, video or document from the [media library](files.md) | |
| `json` | Any JSON value | |
| `select` | One of a list of choices | `options`, the list |
| `relation` | A link to an entry of another collection | `to`, the collection, and `many` for several |
| `blocks` | A list of blocks, in the order the editor chose | `allow`, the block types that may be used |

Every field can also have `required`, which is enforced when an entry is published, and a `label` for the admin. A
collection or singleton can have a `label`, an `icon` and a `previewUrl` (see [Preview](preview.md)). Blocks are
defined next to the collections, under `blocks`, and take every type of field except `blocks`.

## Menu groups

`menu` puts collections and singletons in groups in the admin's left menu. It's easiest to make in the admin (see
[Changing content types](content-types.md#menu-groups)), and looks like this in the file:

```ts
export const schema = defineSchema({
  collections: { /* news, topics, people */ },
  singletons: { /* newsPage */ },
  menu: [
    { label: "News", icon: "newspaper", items: ["news", "topics", "newsPage"] },
    { label: "Company", items: ["people"] },
  ],
})
```

The groups and their `items` show in the order you write them. Each group needs its own `label`, `icon` is the name of a
[Phosphor icon](https://phosphoricons.com), and a collection or singleton can be in one group at most. If you rename a
collection in the file, rename it in `items` too. `menu` only changes the admin, so websites don't notice it.

If the groups changed both live and in your file, `powcket pull` treats the whole menu as one change and asks you to
choose a side with `--prefer`.

## What happens to your content

- **Renames** keep everything, for collections, fields and blocks.
- **Deleting** something that holds content needs your confirmation. `powcket dev` asks. Elsewhere, only
  `powcket apply --allow-destructive` does it. Either way you first see how many entries are affected.
- **Changing a type** keeps the values that fit the new one, and treats the rest as deleted content.
- **Making a field unique** is refused while values repeat or are longer than 500 characters.
- **Making a field required** only warns. Published entries without a value return `null`, even though the
  SDK's types say there is always one, until you fill it in and publish again.

A change applies completely or not at all. While a new version of your deployment starts, an older one
still running on the same database can fail on fields that were renamed or deleted.

See also [Changing content types](content-types.md) for the admin's builder, and [Upgrading](upgrading.md) for moving to a
new version of powcket.
