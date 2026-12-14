# Milestone 8: Release (prepared, not published) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make powcket installable from packed tarballs, add `<Blocks>` for React, ship an example Next.js website with
an end-to-end test of the whole story, prove the packed install in CI, write the docs, and prepare a tag-triggered
release workflow that cannot publish until npm access is added.

**Architecture:** Each package compiles with `tsc` to `dist/` at pack time. The workspace keeps running from `.ts`
source, and `publishConfig` swaps the entry points in the tarball. The example site lives in `examples/next-site` and
uses the workspace packages from source. A smoke script packs and installs the tarballs in an empty folder; CI runs it
on Ubuntu and Windows. The release workflow calls `ci.yml` as a reusable workflow and publishes only from a `v*` tag.

**Tech Stack:** Node >=24, pnpm, TypeScript 7 (`tsc` only; it has no JavaScript API), Vitest 5, Playwright, React 19,
Next.js (latest stable, App Router), GitHub Actions.

**Spec:** `docs/superpowers/specs/2026-12-14-milestone-8-release-design.md` (and the v1 design it builds on,
`docs/superpowers/specs/2026-12-12-powcket-v1-design.md`, sections "Blocks", "Live preview", "Verification").

## Global Constraints

- Nothing is published. No `npm publish`, no npm login, no registry lookups of the names `powcket` or `@powcket`.
- Node 24 or newer and pnpm only. "Setup needs anything beyond Node (no Docker, Redis or native compilation)" is a
  failure. No dependency of an installed package may run an install script or build native code.
- A packed tarball contains no `exports`, `bin`, `main` or `types` entry that points at a `.ts` file.
- The workspace still runs from source: `pnpm check`, the tests and `node examples/quickstart/main.ts` need no build.
- Licences: `powcket` and the admin AGPL-3.0-only; `@powcket/sdk`, `@powcket/schema` and `examples/next-site` MIT.
  The MIT packages never import AGPL code, in `src/` or `dist/` (extend `packages/schema/test/boundaries.test.ts`).
- `@powcket/sdk` keeps zero runtime dependencies besides `@powcket/schema`. React is an optional peer dependency.
- All three packages are version `0.1.0`, released together with the same version.
- The release workflow publishes only from a pushed `v*` tag whose name matches the package versions, after every CI
  job passes, with `--provenance`.
- Performance budgets are measured on the CI runners, per operating system, with room to spare. 128 MB is not a hard
  target. Time to ready counts from process start.
- CI artifact uploads set `retention-days` (screenshots 3, reports 7).
- Copy and docs: sentence case, plain verbs, no marketing. No personal details: placeholder names such as
  "Aisyah Rahman" only.
- Commit trailer: `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- Verification commands: `pnpm typecheck`, `pnpm check` (typecheck and every test), `pnpm build` (admin),
  `pnpm --filter admin e2e`, and from Task 5 `pnpm --filter next-site e2e`.

## Review Focus

1. A user folder with a space in its path (common on Windows, `C:\Users\First Last`): the packed install and
   `npx powcket` must work there. Pinned in Task 6 (the smoke folder's name contains a space).
2. The installed server must find its own files from `dist/`: `powcket --version` prints `0.1.0` and `/admin/` serves
   the admin. Pinned in Task 1 (manifest test) and Task 6 (smoke).
3. `<Blocks>` given `null` (an optional or draft field) renders nothing, and a block type the site doesn't know is
   skipped rather than crashing, with a warning only outside production. Pinned in Task 2.
4. A webhook request with a wrong or missing signature answers 401 and refreshes nothing. Pinned in Task 4.
5. An expired or wrong preview key shows the published page, never a 500. Pinned in Task 4.

---

### Task 1: Build each package for installing

**Files:**
- Create: `tsconfig.build.json` (shared emit settings), `packages/{schema,sdk,server}/tsconfig.build.json`,
  `packages/server/test/packing.test.ts`, `scripts/pack.ts`
- Modify: `packages/{schema,sdk,server}/package.json`, root `package.json`, `.gitignore`,
  `packages/schema/test/boundaries.test.ts`

**Interfaces:**
- Produces: `pnpm --filter <name> build` writes `dist/` (JavaScript, `.d.ts`, declaration maps) for each package.
  Root script `pnpm build:packages` builds all three.
- Produces: `scripts/pack.ts`, run as `node scripts/pack.ts <outDir>`, packs the three packages with `pnpm pack` into
  `<outDir>` and prints the three tarball paths, one per line. Also exported as
  `packAll(outDir: string): Promise<{ schema: string; sdk: string; server: string }>`.
- Produces: in each tarball, `publishConfig`-swapped `exports`/`bin`/`types` pointing at `dist/`; `files` limited to
  `dist`, `README.md`, `LICENSE` (plus `admin` for `powcket`); `version` `0.1.0`; `workspace:*` replaced by `0.1.0`.

- [ ] **Step 1: Write the failing tests.** `packages/server/test/packing.test.ts` packs all three with `packAll` into a
  temp folder (one `beforeAll`, timeout 120 s) and reads each tarball's `package/package.json` and file list:
  - `it("points every entry at dist, never at .ts")`: walk `exports`, `bin`, `main`, `types`; no value ends in `.ts`;
    every value starts with `./dist/` and the file exists in the tarball.
  - `it("ships only what installs need")`: no path under `src/` or `test/`; `LICENSE` and `README.md` present; for
    `powcket`, `admin/index.html` present.
  - `it("is version 0.1.0 with real versions for workspace packages")`: all three `version` `0.1.0`; `powcket`'s
    `@powcket/schema` dependency and the sdk's are `0.1.0`.
  - `it("starts the CLI with node")`: `dist/bin.js` begins with `#!/usr/bin/env node`.
  - `it("finds its own files from dist")`: in an extracted `powcket` tarball, `dist/cli.js`'s `../package.json` and
    `dist/api/app.js`'s `../../admin/` both resolve to files in the tarball.
  - Extend `boundaries.test.ts`: the MIT check also scans `schema/dist/**/*.js` and `sdk/dist/**/*.js` when `dist/`
    exists.
- [ ] **Step 2: Run** `pnpm vitest run packages/server/test/packing.test.ts`. Expected: FAIL (no `scripts/pack.ts`).
- [ ] **Step 3: Implement.**
  - Emit settings: `rootDir: "src"`, `outDir: "dist"`, `declaration`, `declarationMap`, `rewriteRelativeImportExtensions:
    true`, `noEmit: false`, `allowImportingTsExtensions` off for the build. If TypeScript 7 rejects a setting, find
    the equivalent and say so in the report.
  - Each package keeps `exports` (and `bin`) on `./src/*.ts` for the workspace and gets a `publishConfig` with the
    `dist/` equivalents, which `pnpm pack` swaps in. Add `scripts.build` and make `prepack` build the package (and the
    admin, for `powcket`).
  - Add `repository` (`git+https://github.com/codeen15/powcket.git` with `directory`), `homepage`, `bugs`, `keywords`,
    `engines: { "node": ">=24" }` to all three. Set `version` to `0.1.0`.
  - Ignore `dist/` in `.gitignore`.
- [ ] **Step 4: Run** the packing test, `pnpm check` and `node examples/quickstart/main.ts`. Expected: all pass, and the
  quickstart still runs from source with no `dist/` present (delete `dist/` before running it to prove it).
- [ ] **Step 5: Commit** `build(packages): compile to dist for installing, keep the workspace on source`.

### Task 2: `<Blocks>` in `@powcket/sdk/react`

**Files:**
- Create: `packages/sdk/src/react.ts`, `packages/sdk/test/react.test.ts`, `packages/sdk/test/react.test-d.ts`
- Modify: `packages/sdk/package.json` (export `./react`, its `publishConfig` twin, optional peer `react >=19`,
  devDependencies `react`, `react-dom`, `@types/react`), `packages/sdk/src/index.ts` (no change to what it exports;
  React stays out of the main entry)

**Interfaces:**
- Consumes: the block item type from `@powcket/schema` (`{ id: string; type: N } & fields`, a union over allowed types).
- Produces:
  ```ts
  export type BlockComponents<V extends readonly { type: string }[]> = {
    [K in V[number]["type"]]: ComponentType<Extract<V[number], { type: K }>>
  }
  export function Blocks<V extends readonly { id: string; type: string }[]>(props: {
    value: V | null | undefined
    components: BlockComponents<V>
  }): ReactNode
  ```
  Written with `createElement` in a `.ts` file (no JSX setting needed), no hooks, so it works in React Server
  Components. Each item renders `components[item.type]` with the item as props and `key={item.id}`.

- [ ] **Step 1: Write the failing tests.**
  - `react.test-d.ts`, with a schema whose `body` allows `hero` and `quote`:
    - `<Blocks value={entry.body} components={{ hero: Hero, quote: Quote }} />` type-checks, and `Hero`'s props are the
      hero item (`heading: string` when required).
    - `// @ts-expect-error` a `components` object missing `quote`.
    - `// @ts-expect-error` a `Hero` whose props expect a field the hero block doesn't have.
    - `value` accepts `null` and `undefined`.
  - `react.test.ts` (render with `react-dom/server`'s `renderToStaticMarkup`):
    - `it("renders each block with its component, in order")`.
    - `it("renders nothing for null or undefined")` (Review Focus 3).
    - `it("skips a block type it has no component for, and warns outside production")`: an item with
      `type: "newThing"` produces no output and one `console.warn` naming `newThing`; with
      `process.env.NODE_ENV = "production"`, no warning (Review Focus 3).
- [ ] **Step 2: Run** `pnpm vitest run packages/sdk/test/react.test.ts && pnpm typecheck`. Expected: FAIL.
- [ ] **Step 3: Implement** `Blocks` and `BlockComponents` in `packages/sdk/src/react.ts`.
- [ ] **Step 4: Run** the same commands and the Task 1 packing test. Expected: PASS; the sdk tarball's `./react`
  export points at `./dist/react.js` and the boundaries test still passes.
- [ ] **Step 5: Commit** `feat(sdk): render blocks with React components`.

### Task 3: The example website

**Files:**
- Create: `examples/next-site/` with `package.json` (`"name": "next-site"`, private, MIT, scripts `dev`, `build`,
  `start`, `seed`), `LICENSE` (MIT), `next.config.ts`, `tsconfig.json`, `powcket.schema.ts`, `lib/cms.ts`,
  `app/layout.tsx`, `app/page.tsx`, `app/news/page.tsx`, `app/news/[slug]/page.tsx`, `app/whitepapers/page.tsx`,
  `blocks/{Hero,RichText,LatestNews,CallToAction}.tsx`, `blocks/index.ts`, `app/globals.css`
- Modify: root `tsconfig.json` or `package.json` `typecheck` script (type-check the example with the repo's `tsc`)

**Interfaces:**
- Consumes: `createClient`, `Blocks` (`@powcket/sdk/react`), `@powcket/sdk/richtext` if present (else render rich text
  the way the SDK documents).
- Produces: `examples/next-site/powcket.schema.ts` exporting `schema` (and `type Schema = typeof schema`):
  - collections `news` (title required, slug, summary, cover media, body richtext, publishedAt date), `whitepapers`
    (title required, slug, summary, file media, category select with three options), `pages` (title required, slug,
    `body` blocks allowing `hero`, `richText`, `latestNews`, `callToAction`); each with a `previewUrl`.
  - blocks `hero` (heading required, text, image media), `richText` (body richtext), `latestNews` (heading, limit
    number), `callToAction` (label required, href).
- Produces: `lib/cms.ts` exporting `cms(previewKey?: string)` that builds a client from `POWCKET_URL` and
  `POWCKET_TOKEN`, passing the preview key when given.
- Produces: the home page renders the `pages` entry with slug `home` through `<Blocks>`. `LatestNews` is an async
  server component that queries `news` ordered by `publishedAt` desc with the block's `limit`. `/news` and
  `/whitepapers` are listings (`/whitepapers?category=` filters). `/news/[slug]` shows an article.

- [ ] **Step 1: Scaffold** the app with the latest stable Next.js and React 19 as dependencies of `next-site` only.
  TypeScript 7 has no JavaScript API: set `typescript.ignoreBuildErrors: true` in `next.config.ts` and type-check the
  example with the repo's `tsc` instead (add it to `pnpm typecheck`). If Next still demands the `typescript` package
  at build time, add `typescript@^5` as a devDependency of `next-site` only and say so in the report.
- [ ] **Step 2: Write the schema, `lib/cms.ts`, the pages and the block components.** Keep styling to one small
  `globals.css`. Use the components map from Task 2, so a missing block component fails `pnpm typecheck`.
- [ ] **Step 3: Verify** `pnpm typecheck` passes, then deliberately remove `callToAction` from the components map and
  confirm `pnpm typecheck` fails naming it; restore it.
- [ ] **Step 4: Run** `pnpm --filter next-site build` against a local `powcket dev` on the example schema with a read
  token (say in the report how you ran it). Expected: builds.
- [ ] **Step 5: Commit** `feat(examples): add a Next.js website with news, whitepapers and a block-built home page`.

### Task 4: Preview, webhook refresh and seed content

**Files:**
- Create: `examples/next-site/app/api/revalidate/route.ts`, `examples/next-site/components/PreviewListener.tsx`,
  `examples/next-site/seed.ts`, `examples/next-site/README.md`, `examples/next-site/test/site.test.ts`
- Modify: the pages from Task 3 (cache tags, preview handling)

**Interfaces:**
- Consumes: `previewKey`, `onPreviewChange` (`@powcket/sdk/preview`), `readWebhook`, `WebhookError`
  (`@powcket/sdk/webhooks`).
- Produces: `POST /api/revalidate` reads `POWCKET_WEBHOOK_SECRET`, verifies with `readWebhook`, and revalidates the
  paths each event affects: `/`, `/news`, `/news/<slug>` for `news`; `/whitepapers` for `whitepapers`; `/` for `pages`
  with slug `home`; for file events, everything. Answers 204 on success, 401 on `WebhookError`.
- Produces: listing pages and the home page are cached (static with tag- or path-based revalidation). A page given
  `?powcket-preview=<key>` renders dynamically with drafts and mounts `PreviewListener`, which calls
  `onPreviewChange(process.env.NEXT_PUBLIC_POWCKET_URL)`.
- Produces: `node examples/next-site/seed.ts` (env `POWCKET_URL`, `POWCKET_TOKEN` with the write scope) creates and
  publishes three news entries, two whitepapers and the `home` page with one of each block, and is safe to run twice
  (skips slugs that exist).

- [ ] **Step 1: Write the failing tests** in `examples/next-site/test/site.test.ts` (Vitest, node), calling the route
  handler and helpers directly:
  - `it("revalidates the paths a news event affects")`: a signed request for a published `news` entry with slug `a`
    revalidates exactly `/`, `/news`, `/news/a` (mock `next/cache`). Sign it in the test with `node:crypto`, using
    the scheme `readWebhook` verifies (HMAC-SHA256 over `${id}.${timestamp}.${body}`, sent as `v1,<base64>`), so the
    MIT example imports nothing from the AGPL server.
  - `it("answers 401 and refreshes nothing for a wrong signature")` and the same for a missing signature (Review
    Focus 4).
  - `it("shows the published page when the preview key is wrong or expired")`: `cms(badKey)` failing with a 401 makes
    the page's data loader fall back to published content (Review Focus 5). Export the loader so it can be tested
    without rendering.
  - Add `examples/*/test/**/*.test.ts` to the `packages` project's `include` in `vitest.config.ts`.
- [ ] **Step 2: Run** `pnpm vitest run examples/next-site/test`. Expected: FAIL.
- [ ] **Step 3: Implement** the route, the preview handling, the fallback and the seed script. Write the README: start
  powcket on this schema, create a token, set `POWCKET_URL`, `POWCKET_TOKEN`, `NEXT_PUBLIC_POWCKET_URL` and
  `POWCKET_WEBHOOK_SECRET`, run the seed, run the site, add the webhook and the website address in Settings.
- [ ] **Step 4: Run** the tests and `pnpm check`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(examples): refresh the website from webhooks and show drafts in preview`.

### Task 5: The end-to-end story

**Files:**
- Create: `examples/next-site/e2e/playwright.config.ts`, `examples/next-site/e2e/global-setup.ts`,
  `examples/next-site/e2e/site.spec.ts`
- Modify: `examples/next-site/package.json` (script `e2e`, devDependency `@playwright/test` at the admin's version),
  `.github/workflows/ci.yml` (`e2e` job also runs `pnpm --filter next-site e2e`)

**Interfaces:**
- Consumes: `serve()` and the join-link reading in `apps/admin/e2e/support.ts` (import it; don't copy it).
- Produces: global setup copies the example's schema to a temp folder, runs `powcket dev` on the copy (port 4470),
  creates the owner, a write token and a read token, runs the seed, registers the webhook at
  `http://127.0.0.1:4471/api/revalidate`, sets the website address, then runs `next build` and `next start` on port
  4471. Teardown stops both and removes the temp folder. The committed schema is never changed.

- [ ] **Step 1: Write `site.spec.ts`** with the v1 design's story, one test per part:
  1. Add a "Subtitle" text field to News by clicking in the builder and save. Then type-check the site against the
     copy: write a temp `tsconfig.json` that extends the example's, maps its schema import to the copy, and includes
     a probe file reading `news.subtitle`. `tsc -p` on it passes. The same probe against the committed schema fails.
  2. Edit a news draft, open the preview, see the change in the preview pane, publish, and see it on
     `http://127.0.0.1:4471/news/<slug>`.
  3. On the home page entry, reorder two blocks with the keyboard, publish, and check the site's home page shows them
     in the new order.
  4. Publish a new news entry and check it appears on the cached `/news` listing and in the home page's "latest news"
     block, without editing either (the webhook refreshes them).
- [ ] **Step 2: Run** `pnpm --filter next-site e2e`. Expected: 4 passed. Then run `pnpm --filter admin e2e`. Expected:
  every admin spec still passes.
- [ ] **Step 3: Commit** `test(examples): cover the website story end to end`.

### Task 6: Prove the packed install in CI

**Files:**
- Create: `scripts/smoke.ts`, `scripts/budgets.json`
- Modify: `.github/workflows/ci.yml` (new `install` job on `ubuntu-latest` and `windows-latest`; `retention-days` on
  the uploads), `docs/measurements.md`

**Interfaces:**
- Consumes: `packAll` from Task 1.
- Produces: `node scripts/smoke.ts [--budgets scripts/budgets.json] [--record <file>]`:
  1. packs the three packages into a temp folder whose name contains a space (Review Focus 1);
  2. creates an empty project in another such folder and runs `npm install <three tarballs>` (npm, as a user would);
  3. fails if any installed package has a `preinstall`, `install` or `postinstall` script, a `binding.gyp`, or a
     `.node` file;
  4. runs `npx powcket --version` and expects `0.1.0`;
  5. starts `npx powcket start --port 4480` with a new SQLite file and times from process start to the first 200 from
     `/api/health`; checks `/admin/` answers 200 with HTML (Review Focus 2);
  6. reads the server's RSS 3 seconds after ready (on Windows, through `process.memoryUsage`-equivalent reporting the
     server prints, or `tasklist`; your call, same method every run);
  7. type-checks a one-file website importing `createClient`, `Blocks` and a small schema, with the installed
     packages and `tsc`;
  8. measures install size (the `node_modules` folder, in bytes);
  9. prints one JSON line `{ os, installBytes, readyMs, idleRssBytes }`, writes it to `--record` if given, and with
     `--budgets` fails when a value is over that OS's budget.
- Produces: `scripts/budgets.json`, `{ "linux": {...}, "win32": {...} }` with `installBytes`, `readyMs`,
  `idleRssBytes`.

- [ ] **Step 1: Write `scripts/smoke.ts`** and run it locally on Linux: `node scripts/smoke.ts --record smoke.json`.
  Expected: every check passes and one JSON line is printed.
- [ ] **Step 2: Add the `install` CI job** (Ubuntu and Windows): checkout, pnpm, Node 24, `pnpm install
  --frozen-lockfile`, `node scripts/smoke.ts --budgets scripts/budgets.json --record smoke-${{ runner.os }}.json`,
  upload the JSON (retention 7). Add `retention-days: 3` to `admin-screenshots` and `retention-days: 7` to
  `playwright-report`.
- [ ] **Step 3: Set first budgets.** Linux from the local run, with room: install size +25%, ready +100%, idle memory
  +25%. Windows: the same numbers as Linux until CI has measured it, with a comment in `docs/measurements.md` that the
  first CI run on each OS replaces them. Replace the "Proposed budgets" section of `docs/measurements.md` with the
  method, the numbers and the rule ("measured on the CI runners per operating system, with room to spare").
- [ ] **Step 4: Run** `pnpm check`. Expected: PASS.
- [ ] **Step 5: Commit** `ci: install the packed packages in an empty folder and track their size, startup and memory`.

### Task 7: The release workflow

**Files:**
- Create: `.github/workflows/release.yml`, `CHANGELOG.md`, `docs/releasing.md`, `scripts/check-version.ts`,
  `packages/server/test/release.test.ts`
- Modify: `.github/workflows/ci.yml` (add `workflow_call:` to `on:`)

**Interfaces:**
- Produces: `node scripts/check-version.ts <tag>` exits 0 when the tag is `v` plus the shared version of all three
  packages, and 1 with a message naming the mismatched package otherwise.
- Produces: `release.yml`: `on: push: tags: ["v*"]` only. Jobs: `version` (runs `check-version.ts
  ${{ github.ref_name }}`), `ci` (`uses: ./.github/workflows/ci.yml`), `publish` (`needs: [version, ci]`,
  `permissions: { contents: read, id-token: write }`, packs with `scripts/pack.ts` and runs `npm publish
  <tarball> --provenance --access public` for schema, then sdk, then server, with `NODE_AUTH_TOKEN:
  ${{ secrets.NPM_TOKEN }}`). Without the secret or trusted publishing, the publish step fails; nothing else
  publishes.

- [ ] **Step 1: Write the failing test** `packages/server/test/release.test.ts`:
  - `check-version` accepts `v0.1.0`, rejects `v0.1.1` and `0.1.0`, and names the package when one differs (test it on
    a temp copy of manifests, via an exported `checkVersion(tag, manifests)`).
  - Parse `release.yml` as text: its only trigger is a `v*` tag push; `publish` needs `version` and `ci`; every
    `npm publish` line has `--provenance`.
  - `ci.yml` has `workflow_call`.
- [ ] **Step 2: Run** the test. Expected: FAIL.
- [ ] **Step 3: Implement** the script and the workflow. Write `CHANGELOG.md` with a `0.1.0` entry listing what v1
  contains (one line per area: schema file and lifecycle, SDK and types, admin, builder, media, preview, webhooks,
  accounts and tokens, the example). Write `docs/releasing.md`: check the npm names are free, add `NPM_TOKEN` or set
  up trusted publishing, bump all three versions together, update the changelog, tag `vX.Y.Z`, push the tag.
- [ ] **Step 4: Run** the test and `pnpm check`. Expected: PASS.
- [ ] **Step 5: Commit** `ci: prepare a release workflow that publishes from version tags`.

### Task 8: Docs

**Files:**
- Create: `docs/getting-started.md`, `docs/schema.md`, `docs/content-types.md`, `docs/editing.md`, `docs/files.md`,
  `docs/sdk.md`, `docs/preview.md`, `docs/webhooks.md`, `docs/accounts.md`, `docs/hosting.md`, `docs/upgrading.md`,
  `docs/README.md` (index), `CONTRIBUTING.md`, `packages/{schema,sdk,server}/README.md`
- Modify: `README.md`

- [ ] **Step 1: Move** each section of today's `README.md` to the matching `docs/` page, keeping its wording except
  where milestone 8 changed the facts (installing with `npx powcket`, `<Blocks>`). New material: `docs/getting-started.md`
  (from an empty folder to a typed website in a few steps, using `npx powcket dev` and the SDK), the `<Blocks>` section
  in `docs/sdk.md`, and `docs/upgrading.md` (how to move between versions: back up, read the changelog, `powcket
  check`, `powcket apply`).
- [ ] **Step 2: Rewrite `README.md`**: the mark and title (keep the existing `<picture>`), one paragraph on what
  powcket is, a 60-second start, a link list to `docs/`, the example site, and the licence section. Under 120 lines.
- [ ] **Step 3: Write** a short README per package for npm (what it is, install line, one example, link to the docs,
  licence) and `CONTRIBUTING.md` (how to run the checks; outside pull requests wait for the contributor agreement
  decision).
- [ ] **Step 4: Check** every relative link in `README.md` and `docs/*.md` resolves to a file and heading: add
  `packages/server/test/docs-links.test.ts` that parses Markdown links and fails on a missing target. Run `pnpm
  check`. Expected: PASS.
- [ ] **Step 5: Commit** `docs: split the README into guides and add package READMEs`.
