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

### Schema edits in production

Editing content types in production arrives with the admin. powcket is already prepared for it: if a database has
edits that your file doesn't include, `start`, `apply` and `check` stop before changing anything. Run
`powcket pull --database <address>`, commit the file, and deploy again. If you can't reach the database, use
`powcket pull --url <address of the server>` with a `drafts` token in `POWCKET_TOKEN`.

## Accounts and tokens

Everything except `/api/health` and logging in needs an account or a token, including published content.

### The first account

While there is no owner, `powcket dev` and `powcket start` print a setup code. It creates the first one.
There is no login screen until the admin arrives, so for now you send the code yourself:

```
curl http://127.0.0.1:4400/api/auth/join -H "Content-Type: application/json" \
  -d '{"code":"XXXXX-XXXXX-XXXXX-XXXXX","email":"you@example.com","name":"You","password":"at least 10 characters"}'
```

- **Owners** can do everything, including managing accounts and tokens.
- **Editors** can only read, change and publish content.

`powcket invite` makes a code for another editor, and `powcket invite --role owner` for another owner. It
works once, within 7 days, in the same way as the setup code.

**Lost the only owner's password?** Run `powcket invite --role owner` on the server and create a new account
with another email address. powcket sends no email, so there is no reset link. Then remove the old account:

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

```
powcket token create website
```

Give the token to the SDK with `createClient<Schema>({ url, token })`.

| Scope | Can |
|---|---|
| `read` (default) | Read published content and the schema |
| `drafts` | Also read drafts and the schema's history |
| `write` | Also create, change, delete and publish content |

A token is shown once, and works until you run `powcket token remove <id>`, even if whoever made it leaves.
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
```

Tests run on SQLite and on an in-process Postgres. Set `TEST_DATABASE_URL` to also use a real Postgres server.

## License

The server and admin are licensed under [AGPL-3.0](LICENSE). The packages you import into your own
projects, `@powcket/sdk` and `@powcket/schema`, are MIT licensed.
