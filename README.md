<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/brand/icon-white.svg">
  <img src="docs/brand/icon-cobalt.svg" alt="" width="56" height="56">
</picture>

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
| `powcket types` | Writes the schema of a running server to a file, for a website in another repo |
| `powcket token` | Creates, lists and removes API tokens |
| `powcket invite` | Makes a code that creates an account |

Except for `types`, they use `DATABASE_URL`, or a SQLite file in `./powcket-data` if it isn't set. See
`powcket --help`.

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

## Changing content types

Owners can also change content types in the admin, under Content types. Pick a collection, singleton or block on
the left, its fields are in the middle, and the selected field's settings are on the right. Add fields from Add
field, drag them (or move them with the keyboard) to reorder them, and rename anything: renames keep existing
values. Nothing is written until you choose Save changes and confirm the summary of what will change. If a change
would delete content, the summary says how many entries, and you have to tick "Delete this content" first.

### In dev

With `powcket dev`, saving writes `powcket.schema.ts`, just as if you had edited it yourself, and the database
follows. Commit the file as usual. If the file changed on disk since the builder loaded it, saving stops and offers
to reload, so neither change is lost without you knowing.

### In production

With `powcket start`, content types are locked: they match the schema file you deployed. An owner can choose
Unlock editing. Saves then apply to the live site at once, as schema edits stored in the database. The file on the
server isn't changed. Lock again when you're done.

Edits made in production have to reach your code before your next deploy:

1. Run `powcket pull --database <address>`. It adds the live edits to your local `powcket.schema.ts`. If you can't
   reach the database, use `powcket pull --url <address of the server>` with a `drafts` token in `POWCKET_TOKEN`.
2. Commit the file and deploy it.

If you deploy a changed file that doesn't include the database's live edits, `start` stops before changing anything
and asks you to pull first. `apply` and `check` stop the same way for any file without them, even the one you
deployed. Restarting the server on the same file you deployed, without pulling, is fine: it keeps using the live
edits, and prints a reminder to run `powcket pull`.

If you run several copies of the server on one database, each one picks up the others' live edits within a few
seconds.

## Editing content

powcket has an admin for the people who write content. It runs inside the server, at `/admin`.

1. Start the server with `powcket dev` (or `powcket start`).
2. The first time, the terminal prints a link: "Open this link to create the owner account". Open it, then
   choose your email, name and password. The code in the link works once.
3. After that, open `/admin` on the server's address, such as http://127.0.0.1:4400/admin, and log in.

To let someone else in, an owner can make an invite under Settings, then Invites, or run `powcket invite`. Send
them the link.

Each collection has a list you can search, filter and sort, with 25 entries to a page. Select several entries
to publish, unpublish or delete them at once. Singletons, such as site settings, open straight in the editor.

### What the statuses mean

| Status | Meaning |
|---|---|
| Draft | Never published. Websites can't see it, unless they use a `drafts` or `write` token. |
| Published | Websites see exactly what you see in the editor. |
| Changed | Published, and edited since. Websites still see the published version until you choose Publish changes. |

### Saving

There is no Save button. Your changes are saved as a draft shortly after you stop typing, and the top of the
editor says "Saving…", "Saved" or "Not saved". Publishing is a separate step: choose Publish, or Publish changes
for an entry that's already published.

If the server can't be reached, "Not saved" appears with Retry. powcket tries again by itself a few times, and
keeps your changes in the meantime. If your session ends, you're asked to log in again, and nothing you typed is
lost.

### When two people edit the same entry

If someone else saves an entry while you're editing it, you see who it was, and your changes wait. Choose
Reload to see their version, which discards your unsaved changes, or Overwrite to save yours over theirs. If it
was you in another tab, it says so. If you find this out by publishing, you can only Reload, so you see their
version before anything is published.

### Coming later

The admin doesn't have these yet:

- **Media.** Media fields can't be filled in from the admin yet.
- **Preview** of an entry on your website.

## Accounts and tokens

Everything except `/api/health` and logging in needs an account or a token, including published content.

### The first account

While there is no owner, `powcket dev` and `powcket start` print a link with a setup code. Open it to create
the first one, as described in [Editing content](#editing-content). Without a browser, you can send the code
yourself:

```
curl http://127.0.0.1:4400/api/auth/join -H "Content-Type: application/json" \
  -d '{"code":"XXXXX-XXXXX-XXXXX-XXXXX","email":"you@example.com","name":"You","password":"at least 10 characters"}'
```

- **Owners** can do everything, including managing accounts and tokens.
- **Editors** can only read, change and publish content.

In the admin, Settings has Your account, where everyone changes their name and password. Owners also have Team,
to change someone's role or remove them, Invites and Tokens.

`powcket invite` makes a code for another editor, and `powcket invite --role owner` for another owner. It
works once, within 7 days, in the same way as the setup code. Add `--url` with the server's address (or set
`POWCKET_PUBLIC_URL`) to get a link to send instead.

**Lost the only owner's password?** Run `powcket invite --role owner` on the server and create a new account
with another email address. powcket sends no email, so there is no reset link. Then remove the old account under
Settings, then Team, or without a browser:

```
URL=http://127.0.0.1:4400   # or your --public-url
curl $URL/api/auth/login -c cookies.txt -H "Content-Type: application/json" \
  -d '{"email":"new@example.com","password":"..."}'
curl $URL/api/users -b cookies.txt
curl -X DELETE $URL/api/users/<id of the old account> -b cookies.txt \
  -H "Content-Type: application/json" -H "Origin: $URL"
```

Removing someone ends their sessions and the invites they made, but not API tokens they may have copied.
Check `powcket token list` too.

### Tokens for websites and scripts

Owners make them under Settings, then Tokens, or with:

```
powcket token create website
```

Give the token to the SDK with `createClient<Schema>({ url, token })`.

| Scope | Can |
|---|---|
| `read` (default) | Read published content and the schema |
| `drafts` | Also read drafts and the schema's history |
| `write` | Also create, change, delete and publish content |

A token is shown once, and works until it is removed (under Settings, then Tokens, or with
`powcket token remove <id>`), even if whoever made it leaves.
Keep tokens on your server. In a browser everyone can read them, so only use a `read` token there, and only
if all your published content may be public.

If your website is in another repo, `powcket types --url <address>` writes the schema there, so the SDK has
its types. It needs a `read` token in `POWCKET_TOKEN`.

## Hosting

powcket only listens to your own computer unless you change that. To let others reach it, put it behind a
proxy that handles HTTPS, such as Caddy or nginx:

```
powcket start --public-url https://cms.example.com --trust-proxy
```

- `--public-url` is the address people use. powcket needs a domain of its own, not a path on another one.
- `--trust-proxy` tells visitors apart by the address your proxy adds to `X-Forwarded-For`. Without it, all
  visitors look like one, and someone guessing passwords can block everyone from logging in for 15 minutes.
  Caddy adds that address by itself. nginx needs
  `proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;`, or visitors can make one up.
- `--host 0.0.0.0` is only needed if the proxy runs on another computer or in another container. Make sure
  that only the proxy can reach powcket's port, because anyone else could make up their address too.

These can also be set as `POWCKET_HOST`, `POWCKET_PUBLIC_URL` and `POWCKET_TRUST_PROXY=1`.

## Development

Needs Node 24 or newer and pnpm.

```
pnpm install
pnpm check                          # types and tests
node examples/quickstart/main.ts    # create, publish and query content through the SDK
pnpm --filter quickstart dev        # run the server on the example's schema file
pnpm --filter admin dev             # work on the admin at http://localhost:5173/admin/, using the server on port 4400
pnpm --filter admin e2e             # build the admin and check it in a browser
```

`pnpm build` puts the admin in `packages/server/admin`, where the server serves it. For `admin dev`, set
`POWCKET_PORT` if your server runs on another port. The browser checks need Playwright's Chromium once:
`pnpm --filter admin exec playwright install chromium`.

Tests run on SQLite and on an in-process Postgres. Set `TEST_DATABASE_URL` to also use a real Postgres server.

## License

The server and admin are licensed under [AGPL-3.0](LICENSE). The packages you import into your own
projects, `@powcket/sdk` and `@powcket/schema`, are MIT licensed.
