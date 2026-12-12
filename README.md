# powcket

A small, self-hosted headless CMS with a fully typed SDK. Early development, not ready for use.

## The schema file

Your content types live in `powcket.schema.ts`. Run `powcket dev` in an empty folder and it creates one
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

All of them use `DATABASE_URL`, or a SQLite file in `./powcket-data` if it isn't set. See `powcket --help`.

### What happens to your content

- **Renames** keep everything, for collections, fields and blocks.
- **Deleting** something that holds content needs your confirmation. `powcket dev` asks. Elsewhere, only
  `powcket apply --allow-destructive` does it. Either way you first see how many entries are affected.
- **Changing a type** keeps the values that fit the new one, and treats the rest as deleted content.
- **Making a field unique** is refused while values repeat or are longer than 500 characters.
- **Making a field required** only warns. Published entries without a value return `null`, even though the
  SDK's types say there is always one, until you fill it in and publish again.

A change applies completely or not at all. While a new version of your deployment starts, an older one
still running on the same database can fail on fields that were renamed or deleted.

### Schema edits in production

Editing content types in production arrives with the admin. powcket is already prepared for it: if a database has
edits that your file doesn't include, `start`, `apply` and `check` stop before changing anything. Run
`powcket pull --database <address>`, commit the file, and deploy again.

## Development

Needs Node 24 or newer and pnpm.

```
pnpm install
pnpm check                          # types and tests
node examples/quickstart/main.ts    # create, publish and query content through the SDK
pnpm --filter quickstart dev        # run the server on the example's schema file
```

Tests run on SQLite and on an in-process Postgres. Set `TEST_DATABASE_URL` to also use a real Postgres server.

The server has no authentication yet, so it only accepts connections from your own computer.

## License

The server and admin are licensed under [AGPL-3.0](LICENSE). The packages you import into your own
projects, `@powcket/sdk` and `@powcket/schema`, are MIT licensed.
