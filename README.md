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

### Seeing a draft on your website

Preview, at the top of the editor, shows the entry on your website next to its fields, before it's published. It
follows what you type as soon as that is saved. The button is there once [preview](#preview) is set up.

## Files

Owners and editors manage images, videos and documents under Media. Upload them with the button, or drop them on the
page. In an entry, a media field lets you choose a file from the library or upload one right there. Write an alt text
for every image: it describes the image to people who can't see it.

**Anyone who has a file's link can open it**, also before the entry that uses it is published. Links contain a long
random id, so they can't be guessed, but don't upload anything that has to stay secret.

Deleting a file that is used shows which entries use it first. Those entries are left without it.

### On your website

A media field holds only the file's id. Ask for the rest with `include`:

```ts
const [post] = await cms.posts.find({ include: { cover: true } })
if (post.cover) console.log(post.cover.url, post.cover.alt, post.cover.width, post.cover.height)
```

An included file can always be `null`, even if the field is required, because the file may have been deleted. In a
blocks field, `include: { body: true }` also brings in the files inside its blocks. powcket doesn't resize images.

Scripts can upload with a `write` token, by sending the file itself:

```
curl "https://cms.example.com/api/files?name=photo.jpg" -H "Authorization: Bearer $TOKEN" --data-binary @photo.jpg \
  -H "Content-Type: application/octet-stream"
```

### Where files are kept

| `--files` or `POWCKET_FILES` | Files are kept in |
|---|---|
| Not set | A `files` folder next to the SQLite database, or in `./powcket-data` with Postgres |
| `/srv/media` | A `files` folder inside that folder |
| `s3://bucket/folder` | Amazon S3, or anything that works like it, such as Cloudflare R2 or MinIO. The folder is optional |

S3 takes its keys from `AWS_ACCESS_KEY_ID` and `AWS_SECRET_ACCESS_KEY`. Amazon also needs `AWS_REGION`. Others need
their address in `AWS_ENDPOINT_URL_S3` instead. The bucket can stay private, because powcket passes the files on.

- **Back up the files as well as the database.** Neither is complete without the other.
- **Several copies of the server** need S3 or a folder they share.
- **Moving** to another place is copying everything in `files/` there, then changing `--files`.
- **The largest upload** is 50 MB. Change it with `--max-upload` or `POWCKET_MAX_UPLOAD`, in MB. A proxy can have a
  lower limit of its own: nginx refuses more than 1 MB unless you set `client_max_body_size`.

### A domain for files

Files can have their own domain, such as `https://assets.example.com`. An owner sets it under Settings, then Files,
without restarting anything. Each powcket has its own, so each of your sites can use a different one.

1. Point the domain at your server, and let your proxy send it to powcket, just like the main one.
2. Fill it in under Settings, then Files, and choose Check and save. powcket checks that it answers there.

With Caddy, one entry is enough for both, and Caddy gets the HTTPS certificates:

```
cms.example.com, assets.example.com {
  reverse_proxy 127.0.0.1:4400
}
```

With nginx, add the domain to `server_name` and to your certificate, and pass on the name that was asked for:

```
server {
  server_name cms.example.com assets.example.com;
  client_max_body_size 50m;
  location / {
    proxy_pass http://127.0.0.1:4400;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
  }
}
```

On the files domain, powcket only answers for files: the admin and the API aren't there. It recognises the domain by
the `Host` header, so the proxy has to pass that on.

Links are put together when content is read, so new ones use the new domain at once. Links that were already handed out
keep working as long as their domain points to powcket. Static websites need a rebuild. A CDN in front of the domain
works well, because a file never changes: replacing one makes a new link. A deleted file can stay in a CDN or a browser
until that forgets it.

You can also point the domain straight at a public bucket, because the paths are the same (if `--files` names a folder
in the bucket, the domain has to lead to that folder). Two things are then up to you: the check can't succeed, so
choose Save anyway, and SVG and HTML files should be sent as downloads, because they can contain scripts.

## Preview

Preview shows drafts on your own website, inside the editor. It takes three steps.

**1. Say which page shows an entry.** In the schema file, or under Content types in the Preview page box:

```ts
news: { previewUrl: "/news/{slug}", fields: { ... } },
settings: { previewUrl: "/", fields: { ... } }, // a singleton
```

`{id}` and the names of text, slug, select, number and date fields are filled in. For a collection that is on another
website, write the complete address.

**2. Say where your website runs,** under Settings, then Preview. Each powcket has its own, so the one on your computer
can use `http://localhost:3000` while the live one uses the real address.

**3. Let the website read drafts.** powcket adds a key to the page's address. Pass it to the client, and the same
queries give drafts instead of published content. Without a key, nothing changes.

A website with a server, here one that uses standard requests and responses:

```ts
import { createClient } from "@powcket/sdk"
import { previewKey } from "@powcket/sdk/preview"

export async function newsPage(request: Request, slug: string): Promise<Response> {
  const preview = previewKey(request.url)
  const cms = createClient<Schema>({ url: "https://cms.example.com", token: process.env.POWCKET_TOKEN!, preview })
  const entry = await cms.news.findOne({ where: { slug } })
  if (!entry) return new Response("Not found", { status: 404 })
  return new Response(render(entry), {
    headers: { "content-type": "text/html", "cache-control": preview ? "no-store" : "public, max-age=60" },
  })
}
```

And in the browser, on the pages that can be previewed:

```ts
import { onPreviewChange } from "@powcket/sdk/preview"

onPreviewChange("https://cms.example.com") // loads the page again after each save, and keeps its place
```

Without `onPreviewChange` the preview works too, but jumps back to the top after each save. It does nothing for your
visitors, because it only listens to powcket, and only inside its preview.

### A static website

A static website has no page yet for an entry that was never published. Add one page that draws an entry in the
browser, and use it as the preview page: `previewUrl: "/preview?slug={slug}"`. With a function as its second argument,
`onPreviewChange` hands over a new key instead of loading the page again:

```ts
import { createClient } from "@powcket/sdk"
import { onPreviewChange, previewKey } from "@powcket/sdk/preview"

const url = "https://cms.example.com"

async function draw(preview: string | undefined) {
  if (!preview) return // only for the preview
  const cms = createClient<Schema>({ url, preview })
  const slug = new URLSearchParams(location.search).get("slug")
  const entry = await cms.news.findOne({ where: { slug } })
  document.querySelector("main")!.innerHTML = entry ? render(entry) : "Not found"
}

draw(previewKey(location.href))
onPreviewChange(url, draw)
```

### Good to know

- **The website has to allow being shown in the admin.** If the preview stays empty, look for a `X-Frame-Options` header
  and remove it, or for `frame-ancestors` in `Content-Security-Policy`, and add the address of your admin there.
- **Never cache a page that has a key,** in a CDN or in your framework. Otherwise visitors could get to see drafts.
- **A key can read all content, drafts too, for one hour.** It can't change anything, and it stops working when the
  person who opened the preview is removed. It is part of the address, so it can end up in your website's logs, in its
  analytics, and in a link that someone copies.
- **Preview shows every draft,** also those of other entries. Links on the page lead to the published pages.
- **Values can be missing.** A draft may not have everything that is required yet, although the types say it does. A
  page that can't do without a title fails in the preview until there is one.

## Webhooks

powcket can call an address when something changes on the live site, such as to rebuild a static website or refresh a
cached page. Drafts don't count. An owner adds webhooks under Settings, then Webhooks.

**To rebuild a static website,** make a build hook (also called deploy hook) at your host, and add its address as the
webhook. That is all: your host starts a build on any request, and needs nothing of what powcket sends with it.

**To refresh pages yourself,** receive the events in your website. The secret was shown when you added the webhook:

```ts
import { readWebhook } from "@powcket/sdk/webhooks"

export async function POST(request: Request): Promise<Response> {
  try {
    for (const event of await readWebhook(request, process.env.POWCKET_WEBHOOK_SECRET)) {
      if ("entry" in event) refresh(event.type, event.entry.slug, event.entry.previousSlug)
    }
  } catch {
    return new Response(null, { status: 400 }) // powcket tries again later
  }
  return new Response(null, { status: 204 })
}
```

`readWebhook` throws if the request isn't from powcket, was changed, or is more than 5 minutes old. Requests follow
[Standard Webhooks](https://www.standardwebhooks.com), which has libraries for other languages.

| Event | When |
|---|---|
| `entry.published` | Something goes live for the first time, or again after being unpublished |
| `entry.updated` | Changes to something that is live are published |
| `entry.unpublished`, `entry.deleted` | Something that was live is gone |
| `file.updated`, `file.deleted` | The alt text of a file in published content changes, or the file is deleted |
| `test` | An owner chooses Send test |

An entry's event says its `type`, such as `news`, its `id` and its `slug`, with the `previousSlug` if that changed. It
doesn't have the content: read that from powcket, so you always get the newest.

- **Events are collected for about 2 seconds,** so publishing 25 entries at once is one request, and one rebuild.
- **If your website doesn't answer** with a 2xx status within 10 seconds, powcket tries again, with longer and longer
  pauses. After 3 days it drops what it couldn't send, and Settings says so. Rebuild the website then to catch up.
- **An event can arrive twice,** for example if an answer got lost, also together with newer ones. Its `id` stays the
  same, so skip by that if twice is a problem.
- **`powcket dev` only calls addresses on the same computer,** so a copy of the live database can't reach the live
  website.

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

### Tokens for websites and scripts

Owners make them under Settings, then Tokens, or with:

```
powcket token create website
```

Give the token to the SDK with `createClient<Schema>({ url, token })`.

| Scope | Can |
|---|---|
| `read` (default) | Read published content and the schema |
| `drafts` | Also read drafts, the list of files and the schema's history |
| `write` | Also create, change, delete and publish content, and upload and delete files |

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
