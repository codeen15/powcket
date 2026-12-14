# powcket

A small, self-hosted headless CMS with a fully typed SDK. This package is the server, the command line and the admin. It
needs Node 24 or newer, and nothing else: SQLite is built in, and PostgreSQL works too.

```sh
npx powcket dev
```

In an empty folder, this creates `powcket.schema.ts`, starts powcket at http://127.0.0.1:4400, and prints a link to
create the owner account. Describe your content in the file, and the database follows each time you save. Editors work in
the admin at `/admin`. Your website reads the content with the [SDK](https://github.com/codeen15/powcket/blob/main/docs/sdk.md), `@powcket/sdk`.

| Command | What it does |
|---|---|
| `powcket dev` | Runs the server and applies the schema file whenever you save it |
| `powcket start` | Applies the schema file, then runs the server |
| `powcket check` | Shows what applying the schema file would do. Fails if it would be refused |
| `powcket apply` | Applies the schema file |
| `powcket pull` | Adds schema edits made in production to the schema file |
| `powcket types` | Writes the schema of a running server to a file |
| `powcket token` | Creates, lists and removes API tokens |
| `powcket invite` | Makes a code that creates an account |

Run `powcket --help` for the options.

- [Getting started](https://github.com/codeen15/powcket/blob/main/docs/getting-started.md)
- [The schema file](https://github.com/codeen15/powcket/blob/main/docs/schema.md)
- [Hosting](https://github.com/codeen15/powcket/blob/main/docs/hosting.md) and [upgrading](https://github.com/codeen15/powcket/blob/main/docs/upgrading.md)
- [All the docs](https://github.com/codeen15/powcket/blob/main/docs/README.md)

## Licence

AGPL-3.0-only. The packages you import into your own projects, `@powcket/sdk` and `@powcket/schema`, are MIT.
