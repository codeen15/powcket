# Contributing

Thank you for looking at powcket's code.

**Pull requests from outside the project aren't being merged yet.** The project hasn't decided how to handle a
contributor agreement, and until it has, it can't accept code from others. Bug reports and ideas are welcome as
[issues](https://github.com/codeen15/powcket/issues). This page is for whoever works on powcket, and for anyone who wants
to run it from source.

## Set up

You need Node 24 or newer and pnpm. Node runs TypeScript directly, so the workspace needs no build to run its tests.

```
pnpm install
```

## Run the checks

```
pnpm check                          # types and every test
pnpm typecheck                      # only the types
pnpm vitest run <path>              # one test file
pnpm build                          # build the admin into packages/server/admin
pnpm --filter admin e2e             # build the admin and check it in a browser
pnpm --filter next-site e2e         # run powcket and the example website, and check them in a browser
node scripts/smoke.ts               # pack the packages and install them in an empty folder
```

The browser checks need Playwright's Chromium once: `pnpm --filter admin exec playwright install chromium`.

Tests run on SQLite and on an in-process PostgreSQL. Set `TEST_DATABASE_URL` to also use a real PostgreSQL server. Set
`TEST_S3_URL` (such as `s3://powcket-test`) and the `AWS_*` variables to run the S3 tests against a bucket, as the `s3`
job in `.github/workflows/ci.yml` does with [Versity S3 Gateway](https://github.com/versity/versitygw).

`pnpm check` is what CI runs on Linux and Windows, so run it before you push.

## Run it from a clone

To run your working copy instead of the published package, replace `npx powcket` in the docs with
`node <your clone>/packages/server/src/bin.ts`. In a folder of your own, that is:

```
node ../powcket/packages/server/src/bin.ts dev                    # a clone next to this folder
node ../powcket/packages/server/src/bin.ts token create website
```

Or use the example, whose schema file and SDK are already set up:

```
pnpm --filter quickstart dev        # run the server on the example's schema file
node examples/quickstart/main.ts    # create, publish and query content through the SDK
```

## Work on the admin

```
pnpm --filter admin dev             # work on the admin at http://localhost:5173/admin/, using the server on port 4400
```

For `admin dev`, set `POWCKET_PORT` if your server runs on another port.

## Where things are

| Folder | What is in it |
|---|---|
| `packages/server` | `powcket`: the server, the command line and the database |
| `packages/sdk` | `@powcket/sdk`: the client, `<Blocks>`, preview and webhook helpers |
| `packages/schema` | `@powcket/schema`: the schema format, types and validation |
| `apps/admin` | The admin, a React app that the server serves at `/admin` |
| `examples` | `quickstart` and `next-site` |
| `docs` | The guides. Keep them true when you change behaviour |
| `scripts` | Packing, the install check and the version check |

## Rules that matter

- **`@powcket/sdk` and `@powcket/schema` never import code from `powcket` or the admin.** They are MIT, and the server is
  AGPL. A test checks it.
- **Nothing needs more than Node.** No Docker, Redis or native compilation to install or run, and no dependency of a
  package may run an install script.
- **The workspace runs from `.ts` source.** Only a packed tarball points at `dist/`. See `docs/releasing.md`.
- **Tests come first,** and they check behaviour that a user would see.
- **Docs change with the code.** A test fails if a link in the docs leads nowhere.
- **Writing:** sentence case, plain verbs, no marketing. Use placeholder names such as "Aisyah Rahman" in examples, never
  real people's.

Commit messages start with what kind of change it is: `feat`, `fix`, `docs`, `test`, `ci` or `refactor`, such as
`docs: explain the files domain`.
