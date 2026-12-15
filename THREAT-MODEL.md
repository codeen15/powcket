# Threat model: powcket
<!-- threat-model-format: 1 -->

## System
powcket is a self-hosted headless CMS published to npm as three packages: `powcket` (the server, its command line,
and the admin app it serves at `/admin`), `@powcket/sdk` (a typed client, React components, and rich text to HTML)
and `@powcket/schema` (the schema format and its validation). One organisation runs one server for its own content:
single-tenant. The server listens on 127.0.0.1 by default; in production it runs behind an HTTPS proxy with
`--public-url` and `--trust-proxy` (docs/hosting.md). The website builder (`powcket dev`, `powcket build`) turns HTML
templates in `site/` into a static website. Tests, `e2e/`, `examples/` and `scripts/` do not ship.

## Principals
- P1 Website visitor: anyone on the internet who reaches the server's address or a website built by powcket, with
  no account and no token. Controls: requests to every route, including `/api/auth/*`, `/files/*` and `/admin/*`;
  pages on their own websites that a logged-in user's browser opens. Trusted for: `/api/health`, logging in or
  joining with a valid code, and opening a file whose address they know.
- P2 Read token holder: a website or script with a token of scope `read`, which may sit in a browser (docs/accounts.md).
  Controls: queries to `/api/content/*`, `/api/singletons/*` and `GET /api/schema`. Trusted for: published content
  and the schema.
- P3 Drafts or write token holder: a server-side script with a token of scope `drafts` or `write`. Controls: the
  same, plus drafts, releases and files, and with `write` content changes and uploads. Trusted for: what its scope lists
  in `packages/server/src/auth/permissions.ts` `SCOPES`; never accounts, tokens, settings or content types.
- P4 Preview key holder: a website showing drafts in the admin's preview frame, with a key made for a logged-in user,
  valid for one hour. Controls: content reads. Trusted for: published and draft content only.
- P5 Editor: a person with the role `editor`. Controls: entries (text, rich text, blocks, slugs, relations), uploaded
  files with their names and alt text, releases. Trusted for: changing and publishing content and managing files; not
  for accounts, tokens, settings, webhooks or content types.
- P6 Owner: a person with the role `owner`. Controls: everything an editor does, plus users, invites, tokens, the
  files domain, the preview address, webhooks, and content types (which powcket writes to `powcket.schema.ts`).
  Trusted for: all data in this powcket. Not trusted for: running code on the server's machine (assumed).
- P7 Developer and operator: whoever writes `powcket.schema.ts` and `site/`, runs the command line and deploys the
  server. Controls: the schema file, templates, scripts, command-line options and environment. Trusted for:
  everything, including running code.

## Assets
- A1 Drafts and unpublished content: an early or private version of what the organisation will say.
- A2 Accounts: sessions, password hashes, invite and setup codes; taking one over gives its role.
- A3 Tokens and webhook secrets: lasting access to the API, or the ability to forge webhook calls to websites.
- A4 Published content and the built website: what visitors see under the organisation's name; defacing it or
  running script in it.
- A5 The server's machine: files outside the data and site folders, environment variables, code execution.
- A6 Uploaded files: the media library, including files not yet used in published content.

## Wanted
- W1 A visitor (P1) or token holder (P2, P3, P4) reads drafts, accounts, tokens or settings, or changes anything that
  their permission doesn't allow, through the REST API. Where: S1, S2. Why: the API is on the internet. (assumed)
- W2 Script from content or an uploaded file runs in the admin's origin, so an editor (P5) or a visitor (P1) acts
  with an owner's session. Where: S3, S4. Why: it turns an editor or a file into an owner. (assumed)
- W3 Content (P5) or a request to the dev website (P1) makes the website builder read or write outside the site or
  output folder, show drafts in a built website, or put running script into a built page. Where: S5. Why: the website
  is public and the builder is new. (assumed)
- W4 Text that an owner (P6) saves from the admin becomes code in `powcket.schema.ts`, which the server and the command
  line run. Where: S6. Why: it crosses from admin data to code execution (A5). (assumed)
- W5 Another website makes a logged-in user's browser change something, or reads a response with their session.
  Where: S1, S3. Why: sessions are cookies. (assumed)
- W6 Guessing or reusing passwords, setup codes, invite codes, tokens or preview keys faster than the limiter allows,
  or using one after it was removed, expired or used. Where: S2. Why: A2, A3. (assumed)

## Not wanted

## Validation
- V1 A finding names the principal (P1 to P7) who sends the input, the request or file that carries it, and the path
  from the route or command to the operation that does harm.
- V2 A finding that needs an owner (P6) or the developer (P7) to act must show a result beyond what that principal is
  trusted for (P6 code execution on the server is beyond it; P6 reading drafts is not).
- V3 To check one, the tests run with `pnpm vitest run packages/server/test/<file>.test.ts`; the API tests build the
  app in memory (`packages/server/test/access.ts` `openContentApp`).

## Surfaces
### S1 REST API: content, files, releases, schema and settings
- paths: `packages/server/src/api/**`, `packages/server/src/content/**`, `packages/server/src/releases/**`,
  `packages/server/src/webhooks/**`, `packages/server/src/files/**`, `packages/server/src/server.ts`
- reached by: P1, P2, P3, P4, P5, P6
- input: method, path, query, JSON bodies (filters, `include`, entry data), uploaded bytes, Origin and Authorization
  headers, cookies
- invariants:
  - I1 Every route except `/api/health` and the login and join routes is added with a permission, and the request is
    identified and checked before the handler runs. Enforced: `packages/server/src/api/access.ts` `routesOf`,
    `requirePermission`.
  - I2 A permission is granted only by the role, scope or preview key of the request. Enforced:
    `packages/server/src/auth/permissions.ts` `can`.
  - I3 A request that changes something with a session cookie comes from the server's own origin. Enforced:
    `packages/server/src/api/access.ts` `checkOrigin`; non-JSON bodies are refused in `packages/server/src/api/app.ts`
    `createApp`.
  - I4 A read of drafts needs `contentDrafts`. Enforced: `packages/server/src/api/content.ts` `read`.
  - I5 Bodies are limited to 5 MB, thumbnails to 500 kB, uploads to `--max-upload`. Enforced:
    `packages/server/src/api/app.ts` `createApp` (`bodyLimit`).
- sinks: database queries built from filters (`packages/server/src/content/where.ts`), file storage on disk or S3,
  outgoing webhook requests

### S2 Accounts, sessions, tokens and preview keys
- paths: `packages/server/src/auth/**`, `packages/server/src/api/auth.ts`, `packages/server/src/api/access.ts`,
  `packages/server/src/api/preview.ts`, `packages/server/src/preview.ts`
- reached by: P1, P4, P5, P6
- input: email, password, setup and invite codes, session cookie, bearer token, preview key
- invariants:
  - I6 Passwords are stored as scrypt hashes and codes and tokens as hashes. Enforced:
    `packages/server/src/auth/secrets.ts` `hashPassword`, `hashSecret`.
  - I7 Logging in and joining are limited for 15 minutes per visitor, per visitor and email, and per account from
    every network, with counts in the database that copies of the server share. A browser that has logged in to an
    account isn't held back by the account's count. Enforced: `packages/server/src/auth/limiter.ts` `createLimiter`,
    `packages/server/src/api/auth.ts` `takeTry`, `packages/server/src/auth/device.ts`, with the visitor from
    `packages/server/src/api/access.ts` `visitorOf`.
  - I8 A preview key is signed, names its user, expires after one hour, and gives only content reads. Enforced:
    `packages/server/src/auth/preview.ts` `readPreviewKey`; `packages/server/src/auth/permissions.ts` `PREVIEW`.
  - I9 The session cookie is HttpOnly and SameSite=Lax, and Secure when the public address is https. Enforced:
    `packages/server/src/api/auth.ts`.
  - I10 There is always at least one owner. Enforced: `packages/server/src/auth/auth.ts` `keepAnOwner`.
- sinks: session and token rows, the role of an account

### S3 Admin app
- paths: `apps/admin/src/**`, `packages/server/src/api/admin.ts`
- reached by: P5, P6 (their browsers), and P1 through links and the preview frame
- input: content, file names and alt text, labels from the schema, the preview website's pages
- invariants:
  - I11 Every admin page is sent with a Content-Security-Policy of `default-src 'self'`, `frame-ancestors 'none'`, and a
    `frame-src` of only the preview websites. Enforced: `packages/server/src/api/admin.ts` `pageHeaders`.
  - I12 Admin files are served only from inside the built admin folder. Enforced: `packages/server/src/api/admin.ts`
    `readInside`.
- sinks: rendering content and rich text in the editor and preview

### S4 Served files
- paths: `packages/server/src/api/files.ts`, `packages/server/src/files/**`
- reached by: P1
- input: the file's bytes and name, chosen by P5 or P3 at upload
- invariants:
  - I13 A file that would run in a browser is sent as an attachment with `Content-Security-Policy: sandbox`, and every
    file with `nosniff`. Enforced: `packages/server/src/api/files.ts` `serve`; `packages/server/src/files/inspect.ts`
    `opensInBrowser`.
  - I14 On the files domain, only `/files/` answers, so no upload shares an origin with a session. Enforced:
    `packages/server/src/api/app.ts` `createApp`.
- sinks: the browser of whoever opens a file's address

### S5 Website builder
- paths: `packages/server/src/site/**`, `packages/server/src/cli/build.ts`, `packages/server/src/cli/site.ts`,
  `packages/server/src/cli/dev.ts`
- reached by: P5 and P3 (content), P1 (requests to the dev website and visits to the built one), P7 (templates)
- input: published content, request paths to the dev website, the templates of P7
- invariants:
  - I15 Content in a page is escaped for the place it goes: HTML text and attributes, CSS, and JSON in a script.
    Enforced: `packages/server/src/site/values.ts` `escapeHtml`, `escapeCss`, `jsonForScript`.
  - I16 Content can't be put in a `javascript:` address or a script attribute; an address from content that isn't a web
    address, an email address or a path is left out. Enforced: `packages/server/src/site/check.ts`.
  - I17 A build reads published content only. Enforced: `packages/server/src/site/sources.ts`.
  - I18 The build writes only inside its output folder, also for addresses that come from content. Enforced:
    `packages/server/src/site/output.ts`, `packages/server/src/site/paths.ts`.
- sinks: files written by the build, HTML served to visitors, the dev server's file reads

### S6 Schema file and command line
- paths: `packages/server/src/schema-file/**`, `packages/server/src/schema-control.ts`, `packages/server/src/migrate/**`,
  `packages/server/src/cli/**`, `packages/server/src/cli.ts`, `packages/schema/src/**`
- reached by: P6 (content types saved from the admin), P7 (the file and the command line), P1 (a server that
  `powcket pull` or `powcket types --url` reads)
- input: schema definitions, labels and names, command-line options, responses of a remote powcket
- invariants:
  - I19 A schema saved from the admin is validated and written as JSON values inside `defineSchema(...)`, with
    everything outside it kept. Enforced: `packages/server/src/schema-file/write.ts` `formatSchema`, `replaceSchema`;
    `packages/schema/src/validate.ts`.
  - I20 Applying a schema refuses a change that would delete content unless it is confirmed. Enforced:
    `packages/server/src/migrate/plan.ts`.
- sinks: `powcket.schema.ts` (imported and run), database tables

### S7 SDK
- paths: `packages/sdk/src/**`
- reached by: P1 through content shown on websites, and through the API's responses
- input: content, including rich text and blocks, from a powcket server
- invariants:
  - I21 Rich text becomes HTML with text escaped and only safe link addresses. Enforced: `packages/sdk/src/richtext.ts`
    `toHTML`.
- sinks: HTML that websites put into their pages

## Global invariants
- G1 Nothing is cached unless a route says so. Enforced: `packages/server/src/api/app.ts` `createApp`.
- G2 The content API allows other origins only without cookies; any site may read it with a token. Enforced:
  `packages/server/src/api/app.ts` `openToWebsites`.
