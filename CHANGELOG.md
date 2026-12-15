# Changelog

All three packages (`powcket`, `@powcket/sdk` and `@powcket/schema`) are released together and share a version.

## Unreleased

### Added

- **The website builder:** powcket can build your website itself, from HTML pages in a `site` folder next to the schema
  file. Pages, layouts and components are filled with published content, with classes, your own scripts and libraries
  from a CDN. `powcket dev` serves the website with live reload and shows drafts in the editor's preview,
  `powcket build` writes a static website with a sitemap, structured data and tags for sharing, and
  `powcket site init` makes one to start from. See [The website builder](docs/website.md) and
  [`examples/simple-site`](examples/simple-site).
- **Content releases:** publish or unpublish many entries at the same moment, right away or at a set time. If one of them
  can't be published, nothing goes live, and the release says what to fix. See
  [Content releases](docs/content-releases.md).
- **API page:** every collection and singleton shows what the API sends for it: the real response, the request as SDK
  code and as a `curl` command, and what each field is. See [The SDK](docs/sdk.md#see-what-a-type-sends).

- **Menu groups:** put collections and singletons that belong together in a group that opens and closes in the left menu.
  Owners make, name and order groups in Content types, and they are saved in the schema file. See
  [Menu groups](docs/content-types.md#menu-groups).

### Fixed

- **Logging in:** trying many different emails no longer clears the count of tries for a visitor or an email, which
  let someone guess passwords without waiting. When powcket counts tries for 10,000 at once, a try from someone new is
  refused until a count ends.
- **Labels:** the label of a collection, singleton, block or field shows everywhere in the admin. Before, only Content
  types showed it, and the rest of the admin showed the name in code.
- **Left menu:** it is a little wider. A name that is still too long stays on one line, and shows in full when you
  point at it.
- **Left menu:** it stays in view while a long page scrolls, so Media, Settings and your account are always at hand. When
  the collections and singletons don't all fit, only they scroll.

## 0.1.0 (2026-12-14)

The first version.

- **Schema file and lifecycle:** content types live in `powcket.schema.ts`. `powcket dev` and `powcket start` apply
  it to a SQLite or PostgreSQL database and keep the content. Renames are recognised, destructive changes need
  confirmation, and `check`, `apply` and `pull` cover CI and production edits.
- **SDK and types:** `@powcket/sdk` is a typed client for reading and writing content, with filters, `include` for
  relations and files, and types inferred from the schema. `@powcket/sdk/react` has `<Blocks>`, which draws a blocks
  field with your own components, and `<RichText>`. `@powcket/sdk/richtext` turns a rich text field into safe HTML.
- **Admin:** an editor for entries with lists, search, filters, drafts, publishing, and a warning when two people edit
  the same entry. It runs inside the server at `/admin`.
- **Builder:** owners change collections, singletons, blocks and fields in the admin. In production, content types are
  locked unless an owner unlocks them.
- **Media:** images, videos and documents, kept on disk or in S3-compatible storage, with an optional domain for files.
- **Preview:** drafts show on your own website inside the editor, and follow what you type.
- **Webhooks:** powcket calls an address when live content changes. Requests follow Standard Webhooks, and
  `@powcket/sdk/webhooks` reads them.
- **Accounts and tokens:** owners and editors log in with a password. API tokens have a scope, and `powcket invite`
  and `powcket token` manage both from the command line.
- **Example:** `examples/next-site` is a Next.js website that reads from powcket, draws blocks, refreshes on webhooks
  and shows drafts in preview.
