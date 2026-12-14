# powcket v1: design and build plan

## Context

powcket ("power + pocket") is an open-source, self-hosted headless CMS with an SDK. A cloud plan comes later. The repo is empty, so this is a new build.

**Why someone switches to it:** you click to define content, and your code has the types immediately, from a CMS that runs as one small process.

### Decided by you
- Open source and self-hosted first, cloud later
- Strengths: tiny to run, excellent typed SDK, content types defined by clicking
- The schema lives in a file, with an optional live unlock in production
- TypeScript server, with SQLite or PostgreSQL
- Content only: no accounts for an app's visitors
- Live preview is in v1
- Reusable blocks are in v1: developers define them, editors build pages from them, and the site renders them with its own components
- License: AGPL-3.0 for the server and admin, MIT for `@powcket/sdk` and `@powcket/schema`
- Admin look: "pocket tool". Icons: Phosphor

### Approaches considered
| Approach | Trade-off | Result |
|---|---|---|
| TypeScript server on Node | One language, shared types; needs Node | **Picked** |
| Go binary + TS SDK | Smallest footprint; duplicate type and validation logic | Rejected |
| Library inside the user's app | No extra server; tied to frameworks, harder to offer as cloud | Rejected |

### Not in v1
Plugins (including custom input widgets in the admin), blocks nested inside blocks, GraphQL, translations, realtime, scheduled publishing, image resizing, visitor accounts, public submissions, billing, multi-tenancy.

### It has failed if
- Setup needs anything beyond Node (no Docker, Redis or native compilation)
- SDK types can disagree with the API without an error
- A deploy silently loses content or live schema edits

## Design

Details below are my calls unless listed under "Decided by you".

### Packages (pnpm workspace)
```
packages/schema   @powcket/schema  defineSchema, field types, validation, diff
packages/sdk      @powcket/sdk     fetch-based client, no runtime dependencies
packages/server   powcket          CLI + API + built admin (what users install)
apps/admin        private          React app, bundled into packages/server
examples/next-site                  end-to-end example, also used by tests
```
**Licenses:** each package has its own `LICENSE` file and `license` field. The example site is MIT. The MIT packages must never import from the AGPL ones, and CI checks this.
**Stack:** Node >=24, Hono, Kysely, Zod, React, Vite, TanStack Router and Query, Tailwind, shadcn/ui, Phosphor icons, Tiptap, Vitest, Playwright.
**SQLite:** the built-in `node:sqlite`, through a thin wrapper for Kysely's own SQLite dialect, so there is no native dependency. Checked on this machine: JSON functions, FTS5, and column rename/drop all work.
**Postgres:** `pg`, enabled by `DATABASE_URL`.

### Schema file
```ts
// powcket.schema.ts: edited by the admin, safe to edit by hand
import { defineSchema } from "@powcket/schema"
export const schema = defineSchema({
  collections: {
    posts: {
      id: "c_x81k",
      previewUrl: "/posts/{slug}",
      fields: {
        title:  { id: "f_a8k2", type: "text", required: true },
        slug:   { id: "f_p03d", type: "slug", from: "title" },
        author: { id: "f_77qz", type: "relation", to: "authors" },
      },
    },
  },
  singletons: {},
})
export type Schema = typeof schema
```
- Stable ids let a rename keep its data. Missing ids are filled in by `powcket dev`.
- It must stay a plain literal. powcket reads it without running it, so checking a file never executes code. Anything but plain values is an error that names the line.
- Only the object inside `defineSchema({ ... })` is ever rewritten. Comments in it are lost, and everything outside it is kept.
- powcket compares the file's text before writing, so it never overwrites an edit made by hand in the meantime.
- Field types: text, rich text, number, boolean, date, select, media, relation (one or many), JSON, slug, blocks.

### Blocks
```ts
blocks: {
  hero: { id: "b_h31m", fields: { heading: { id: "f_q2", type: "text" }, image: { id: "f_q3", type: "media" } } },
},
collections: {
  pages: { id: "c_p9", fields: { body: { id: "f_r1", type: "blocks", allow: ["hero"] } } },
}
```
- Block types are defined once at the top level of the schema, by clicking or by hand, and can be used in any collection or singleton.
- Block fields can be any type except `blocks`. Nesting waits until after v1.
- Each page owns its block content. To share the same content across pages, make it a collection entry and link to it with a relation field.
- **Storage:** one ordered JSON column per blocks field. Items are keyed by block and field ids, so renames don't rewrite content. Filtering by values inside blocks isn't supported in v1.
- **Validation:** every item is checked against its block type on write. Removing a block type or field that content uses counts as a destructive change.
- **Types:** the SDK returns a union keyed on `type`, so checking `block.type === "hero"` gives the hero fields. `include: { body: true }` loads media and relations inside blocks, and a deleted target returns `null`.
- **Rendering:** `@powcket/sdk/react` exports `<Blocks value components />`, where a missing component is a type error. React is an optional peer dependency. Other frameworks loop over the array.
- If the CMS sends a block type the deployed site doesn't know yet, it is skipped with a development warning rather than crashing the page.

### Post types and listing pages
- Every collection gets its own section in the admin sidebar, so editors add News or Whitepapers without a developer.
- **Different fields** (a whitepaper needs a PDF): use separate collections. **Same fields, different label:** use one collection with a select field, and filter by it in the admin list and the SDK.
- A listing page is a normal query such as `cms.news.find({ orderBy: { publishedAt: "desc" } })`, so published entries appear without editing the page.
- A listing can also be a block: the developer defines `latestNews` with a `limit` field, and its component runs the query. Editors can then place it on any page. This needs no special block type.
- **Freshness:** sites that fetch per request show a post as soon as it's published. Cached or static sites refresh through the webhook sent on publish, update, unpublish and delete, which includes the collection, entry id and slug. Changing the alt text of a published file, or deleting it, sends one too.

### Schema changes and live unlock
- The database records every applied schema in `_schema_revisions`, marked `file` or `live`.
- **Dev:** clicks write the file, then the diff is applied to the database.
- **Production:** locked by default. On boot, the server applies the file's diff.
- **Unlocked:** an owner unlocks editing in the admin. Edits apply immediately and are recorded as `live`.
- **`powcket pull`** replays live edits onto the local file and records which live revision it includes, as `pulledRevision` in the file. It reads the database, or a running server with `--url` and a token with the `drafts` scope. If both sides changed the same field, it stops and shows both versions.
- **Deploy guard:** if the newest live edit in the database isn't the file's `pulledRevision`, the server exits before changing anything and says to run `powcket pull`. `powcket check` does the same test in CI.
- **Destructive changes** need confirmation in dev and `powcket apply --allow-destructive` in production. A change only counts as destructive if it affects stored content (see the table below).
- **Blocked changes** can't be confirmed, because the content has to be fixed first: making a field unique while values repeat or exceed 500 characters.
- **Turning `required` on** only warns. Published entries without a value return `null` until they are filled in and republished.
- Migrations run in one transaction, behind a lock on both databases, so two instances can't migrate at once.
- A table that powcket has no record of creating is never taken over. This includes databases from milestone 1, which had no revisions.

| Change | Kept | Lost |
|---|---|---|
| Drop a collection, singleton or field | | Its entries or values |
| Drop a block type or block field | | Block items or values using it |
| Block removed from `allow` | | Items of that type in that field |
| `slug`, `select` or `date` to `text`; `richtext` to `json` | Everything | |
| `text` or `select` to `slug`; `text` or `slug` to `select`; removing a select option | Values valid under the new field | The rest |
| Relation from one to many | Everything | |
| Relation from many to one | The first link | Other links |
| Relation pointing to another collection, or any other type change | | All values |

### Content storage
- Each collection gets a real table with real columns. Many-relations use join tables with a position.
- Rows are keyed by `(id, stage)`. The `draft` row always exists and is the working copy. The `published` row exists once published, so editing never affects the live site.
- Unique constraints apply per stage. Unique text is limited to 500 characters, because Postgres can't index much more.
- Drafts may be incomplete. Required fields are enforced on publish.
- A `version` number goes up on every draft change and is copied on publish.
- Dates, JSON, rich text and blocks are stored as text on both databases, so sorting and matching behave the same.

### API and SDK
```ts
const cms = createClient<Schema>({ url, token })
const posts = await cms.posts.find({
  where: { author: { name: "Addin" } },
  include: { author: true },       // result type gains the full author
  orderBy: { publishedAt: "desc" },
  limit: 20,
})
```
- Reads return published content by default, so the `status: "published"` filter from our earlier sketch isn't needed. Drafts require `stage: "draft"` and a token that allows it.
- Methods: `find`, `findOne`, `count`, `create`, `update`, `delete`, `publish`, `unpublish`. Singletons have `get`, `update`, `publish`.
- Draft reads type every field as nullable. Published reads type required fields as always present.
- An included relation can always be `null`, even if required, because its target may be deleted or unpublished. Without `include`, a relation or media field is `{ id }`.
- `include: { cover: true }` gives a file as `{ id, url, name, type, size, width, height, alt }`, or `null` if it was deleted. The `url` is put together when reading, from the files domain in Settings, `--public-url`, or the address of the request.
- A filter containing `undefined` throws in the SDK instead of matching everything.
- Types are inferred from `Schema` with no code generation. If the website is in another repo, `powcket types --url` fetches the schema file.
- The API is plain REST with JSON. Reads use GET so they can be cached, and includes are capped at 3 levels and 20,000 added entries per answer.
- `@powcket/sdk/richtext` renders rich text to safe HTML.

### Admin
Screens: login, entry list, entry editor with side-by-side preview, media library, content type and block builder, and settings (team, tokens, webhooks, schema lock).

### Design system
- **Direction, "pocket tool":** compact and tactile, like a well-made handheld device. Solid surfaces, one bold accent colour, small rounded controls. No gradients or glass effects.
- **Tokens:** colour, spacing, radius, type and motion as CSS variables in `apps/admin/src/styles/tokens.css`. Components use tokens only, never raw values. Light and dark both ship in v1.
- **Base components:** shadcn/ui, copied into `apps/admin/src/components/ui` and restyled with our tokens.
- **powcket components:** field row, block card, publish status, schema-lock banner, preview frame, icon picker.
- **Fonts:** open-licensed and bundled, so the admin makes no outside requests.
- **Accessibility:** WCAG AA contrast, full keyboard use (including reordering blocks), visible focus, and reduced motion respected. Status is never shown by colour alone.
- **Still yours to choose, from mockups:** accent colour, typeface and density. I'll show the content list, entry editor with blocks, and content type builder in light and dark. Nothing in the admin gets built until you approve them.

### Icons
- Collections, singletons and blocks take an optional `icon`, such as `icon: "newspaper"`, chosen from a searchable picker. Each kind has a default.
- Names are Phosphor's, saved in the schema file and typed so editors autocomplete them. An unknown name shows the default icon rather than failing.
- Regular weight by default, filled for the selected item.
- Interface icons are bundled individually. The full set loads only when the picker opens or a schema needs an icon from it.

### Live preview
1. The editor opens the page in the type's `previewUrl`, a path on the website address from Settings, in an iframe with a signed key that works for an hour.
2. The website passes that key to `createClient`, which then reads drafts. The key reads content and nothing else.
3. Autosave sends the iframe a message, and `onPreviewChange()` from `@powcket/sdk/preview` refreshes the page. Message origins are checked.

### Security
- First run prints a one-time setup code in the terminal, so a stranger can't claim a new instance.
- Passwords use scrypt. Sessions are HttpOnly cookies with origin checks, and login is rate limited.
- **Owner:** everything. **Editor:** content and media only.
- API tokens are stored hashed, with three scopes: read published, read drafts, write. Each includes the ones before it.
- **Published content needs a token too.** Only `/api/health`, the login routes and files (`/files/`) are open. Anyone with a file's link can open it.
- **Setup codes and invites are the same thing:** a code that creates one account. A setup code makes an owner and only works while there is no owner. Invites last 7 days, and end when the owner who made them is removed or becomes an editor.
- `powcket token` and `powcket invite` work on the database directly. `powcket invite --role owner` is the way back in after losing the only owner's password, since powcket sends no email. Anyone who can write to the database can therefore become an owner.
- Tokens outlive the user who created them, so removing a colleague doesn't take the website down. They never manage users or other tokens.
- Content can be read from any website's browser code, but only with a token, never with a cookie.
- Login and joining allow 10 tries per visitor and email, and 100 per visitor, in 15 minutes. Counts are kept in memory, per process.

| Permission | Routes | Preview key | `read` | `drafts` | `write` | Editor | Owner |
|---|---|---|---|---|---|---|---|
| `content` | Published reads | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| `contentDrafts` | Draft reads | ✓ | | ✓ | ✓ | ✓ | ✓ |
| `read` | The current schema | | ✓ | ✓ | ✓ | ✓ | ✓ |
| `drafts` | The list and details of files, the schema's history | | | ✓ | ✓ | ✓ | ✓ |
| `write` | Create, update, delete, publish, unpublish; upload, change and delete files | | | | ✓ | ✓ | ✓ |
| `account` | Your own name and password, opening a preview | | | | | ✓ | ✓ |
| `manage` | Users, invites, tokens, the files domain, the website address, webhooks | | | | | | ✓ |

- Uploads have a size limit. SVG and HTML files are served as downloads.
- Team invites are copyable links, so no email setup is needed.
- Webhooks are signed, stored, and retried with backoff.

### Leaving room for cloud
Each instance is self-contained, and database and file storage sit behind interfaces. The cloud version can run many isolated instances without changing the core.

## Build order

This is too big for one implementation pass. Each milestone gets its own detailed test-first plan and ends with something that works.

1. **Core slice:** workspace, schema package, both databases, read/write API, draft and published stages, typed SDK, including block storage and types. *Done when a script creates and queries typed posts and block-based pages on SQLite and Postgres.*
2. **Schema lifecycle:** diffing, migrations, destructive checks, revisions, live edits, `pull`, `check`, deploy guard.
3. **Auth and tokens:** setup code, login, roles, scopes.
4. **Admin, content:** mockups for your approval, then tokens and base components, login, lists, editor, rich text, and the block editor (add, reorder, duplicate, remove).
5. **Admin, content type builder:** clicking creates collections, fields and blocks in the schema file, plus the production lock and unlock, and the settings screens for the team, invites and tokens.
6. **Media:** local disk and S3-compatible storage, media library.
7. **Live preview and webhooks.**
8. **Release:** the `<Blocks>` React helper, example site with News and Whitepapers collections, a block-built page, a "latest news" block and webhook refresh, docs, `npx powcket` packaging, CI.

Milestones 1 and 2 come first because the schema and type system carry the most risk.

### First steps after approval
1. Save this design as `docs/superpowers/specs/2026-12-12-powcket-v1-design.md` and commit it.
2. Use `superpowers:writing-plans` to write the detailed plan for milestone 1.
3. Build milestone 1 on a branch. Main files:
   - `packages/schema/src/{define,fields,infer,validate}.ts`
   - `packages/server/src/db/{dialect-sqlite,dialect-postgres,tables}.ts`
   - `packages/server/src/api/{app,query}.ts`
   - `packages/sdk/src/{client,types}.ts`

## Verification

- **Both databases:** one shared test suite runs on SQLite and on PGlite (Postgres in-process, as Docker isn't installed here). CI also runs it on a real Postgres server.
- **Types:** Vitest type tests cover `where`, `include`, block unions and result types, including code that must fail to compile.
- **Schema lifecycle:** tests for renames keeping data, blocked destructive changes, `pull` conflicts, and the deploy guard leaving the database untouched.
- **Admin design:** automated accessibility checks and screenshots of the main screens in light and dark, plus a keyboard-only run through creating and publishing an entry.
- **Permissions:** every API route is tested against every role and token scope.
- **End to end (Playwright):** run `powcket dev`, add a field by clicking, check that the example site type-checks with it, edit a draft, see it in the preview, publish it, see it live. Then build a page from blocks, reorder them, and check the site matches. Publish a news entry and check it appears in the cached listing page and the "latest news" block without editing either.
- **Tiny to run:** CI installs the packed package in an empty folder, confirms no native builds, and tracks install size, startup time and idle memory. Budgets are set from milestone 1 measurements.

## Please check
- **Outside contributions:** if the cloud plan will ever include closed-source changes to the server, contributors need to sign an agreement (CLA) first, because AGPL would otherwise apply to their code in your hosted version too. Decide before accepting the first pull request. This is worth a quick check with a lawyer.
- **npm name:** I haven't checked whether `powcket` and `@powcket` are free, because that would send your project name to an outside service. Check before the first release, ideally now.
