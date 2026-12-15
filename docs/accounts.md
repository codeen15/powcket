# Accounts and tokens

Everything except `/api/health` and logging in needs an account or a token, including published content.

## The first account

While there is no owner, `powcket dev` and `powcket start` print a link with a setup code. Open it to create
the first one, as described in [Editing content](editing.md). Without a browser, you can send the code
yourself:

```
curl http://127.0.0.1:4400/api/auth/join -H "Content-Type: application/json" \
  -d '{"code":"XXXXX-XXXXX-XXXXX-XXXXX","email":"you@example.com","name":"You","password":"at least 10 characters"}'
```

- **Owners** can do everything, including managing accounts and tokens.
- **Editors** can only read, change and publish content, and manage files.

In the admin, Settings has Your account, where everyone changes their name and password. Owners also have Team,
to change someone's role or remove them, Invites, Tokens, Files, Preview and Webhooks.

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

## Too many tries

Logging in and joining are limited, to make passwords hard to guess: 100 tries every 15 minutes from one network,
10 of them for one email, and 100 for one account from every network together. Copies of the server that share a
database count together. A browser that has logged in to an account before isn't held back by that account's count,
so someone who uses it up can't keep you out. On a new computer, wait 15 minutes, or use `powcket invite` as above.

## Tokens for websites and scripts

Owners make them under Settings, then Tokens, or with:

```
powcket token create website
```

Give the token to the SDK with `createClient<Schema>({ url, token })`.

| Scope | Can |
|---|---|
| `read` (default) | Read published content and the schema |
| `drafts` | Also read drafts, releases, the list of files and the schema's history |
| `write` | Also create, change, delete and publish content, work with releases, and upload and delete files |

A token is shown once, and works until it is removed (under Settings, then Tokens, or with
`powcket token remove <id>`), even if whoever made it leaves.
Keep tokens on your server. In a browser everyone can read them, so only use a `read` token there, and only
if all your published content may be public.

If your website is in another repo, `powcket types --url <address>` writes the schema there, so the SDK has
its types. It needs a `read` token in `POWCKET_TOKEN`.
