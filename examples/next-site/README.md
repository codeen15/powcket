# Harbour Works, an example website

A Next.js website (App Router) that reads its content from powcket: news, whitepapers and a home page built from
blocks. It shows how to:

- read published content with a typed client (`lib/cms.ts`),
- draw blocks with React components (`blocks/`),
- refresh cached pages when powcket sends a webhook (`app/api/revalidate/route.ts`),
- show drafts in powcket's preview, and keep them up to date as you type (`proxy.ts`, `app/preview/`).

## Run it

You need Node 24 or newer and two terminals. powcket's schema for this site is `powcket.schema.ts`.

**1. Start powcket on that schema,** in this folder:

```
npx powcket dev
```

(In a clone of this repository, powcket runs from source, so use `node ../../packages/server/src/bin.ts dev` instead.
Do the same for the `npx powcket` command in step 2.)

The first time, it prints a link to create the owner account. Open it, then log in at http://127.0.0.1:4400/admin.

**2. Make two tokens** under Settings, then Tokens, or with `npx powcket token create <name> --scope <scope>`:

- one with the `write` scope, for the seed script,
- one with the `read` scope, for the website.

**3. Set the environment.** Next reads `.env.local` in this folder:

```
POWCKET_URL=http://127.0.0.1:4400
POWCKET_TOKEN=<the read token>
NEXT_PUBLIC_POWCKET_URL=http://127.0.0.1:4400
POWCKET_WEBHOOK_SECRET=<shown in step 6>
```

`NEXT_PUBLIC_POWCKET_URL` is the address of powcket that people's browsers use. It is only used to talk to
powcket's preview, and it is public, so it never holds a token.

**4. Add example content.** The seed script creates and publishes three news entries, two whitepapers and the home
page, with one block of each kind. It skips what exists, so it is safe to run twice. Give it the write token:

```
POWCKET_URL=http://127.0.0.1:4400 POWCKET_TOKEN=<the write token> pnpm seed
```

**5. Run the website:**

```
pnpm build
pnpm start
```

Then open http://localhost:3000. Use `pnpm build` and `pnpm start`, not `pnpm dev`, to see pages being kept and
refreshed, as the next two steps need.

**6. Refresh pages when content changes.** In powcket, under Settings, then Webhooks, add
`http://localhost:3000/api/revalidate`. powcket shows a secret that starts with `whsec_`. Put it in
`POWCKET_WEBHOOK_SECRET` and restart the website. Choose Send test: the route answers 204.

(`powcket dev` only calls addresses on the same computer, so `localhost` works. A live powcket needs a public
address for the website.)

**7. Preview drafts.** Under Settings, then Preview, set the website address to `http://localhost:3000`. Open an
entry in the admin and choose Preview. Each content type has a `previewUrl` in the schema that says which page shows it.

## How it works

**Pages are built once and refreshed by webhooks.** The home page, `/news`, and each `/news/<slug>` are static. When
you publish, update or unpublish something, powcket calls `/api/revalidate`. The route checks the signature with
`readWebhook` and calls `revalidatePath` for the pages that the event affects:

| Event for | Refreshes |
|---|---|
| `news` | `/`, `/news` and `/news/<slug>` (the old slug too, if it changed) |
| `whitepapers` | `/whitepapers` and each `/whitepapers/<category>` |
| `pages` with the slug `home` | `/` |
| a file | every page |

A request with a wrong or missing signature gets a 401 and refreshes nothing. The category filter on whitepapers is
a path, `/whitepapers/<category>`, so that those pages are static too.

**Drafts never share a page with visitors.** powcket opens the page with `?powcket-preview=<key>`. A page that
reads that would have to be built for every request, so `proxy.ts` sends such a request to the same page under
`/preview/<key>`, which is never kept, and marks it `noindex`. The address in the browser doesn't change. There the
page reads drafts with the key (`lib/content.ts`), and `PreviewListener` loads it again after each save. If powcket
doesn't accept the key, for example because it expired after an hour, the page shows what is published.

## Using it outside this repository

In `package.json`, `@powcket/schema` and `@powcket/sdk` are `workspace:*`, which only works inside this repository's
pnpm workspace. If you copy the example elsewhere, replace both with a real version range, such as `^0.1.0` once that
version is published.

## Files

| | |
|---|---|
| `powcket.schema.ts` | The content types and blocks |
| `lib/cms.ts` | The typed client |
| `lib/content.ts` | Reads with a preview key, falling back to published content |
| `lib/revalidate.ts` | Which pages an event changes |
| `app/` | The pages, `api/revalidate` and the `preview/` pages that reuse them |
| `blocks/` | One React component for each block |
| `proxy.ts` | Sends requests with a preview key to `/preview/<key>` |
| `seed.ts` | Example content |

## Licence

MIT.
