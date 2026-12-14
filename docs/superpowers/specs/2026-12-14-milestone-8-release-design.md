# Milestone 8: release (prepared, not published)

## Intent

A stranger runs `npx powcket dev`, defines content by clicking, and has a typed website reading it within minutes.
That is the promise in the v1 design ("you click to define content, and your code has the types immediately, from a
CMS that runs as one small process"). Milestones 1 to 7 built the CMS. This one makes it installable, shows it working
in a real website, documents it, and gets everything ready to publish, without publishing.

Spec: `docs/superpowers/specs/2026-12-12-powcket-v1-design.md`, build order item 8, and its Verification section
("End to end" and "Tiny to run").

## Decided by you

- Prepare the release but don't publish. Nothing goes to npm in this milestone, and the npm names aren't checked
  against the registry. Publishing, and checking `powcket` and `@powcket`, wait for your go-ahead.
- The six parts below, as proposed.
- Performance budgets are re-measured on the CI runners per operating system, not held to 128 MB.

## Goals

1. **Installable packages.** `powcket`, `@powcket/sdk` and `@powcket/schema` work when installed from a packed
   tarball: `npx powcket dev` starts, and a website imports the SDK with full types.
2. **`<Blocks>` for React** in `@powcket/sdk/react`.
3. **An example website**, `examples/next-site`, that shows everything a developer needs: listings, a page built from
   blocks, a "latest news" block, live preview and webhook refresh.
4. **CI proves the promise:** install from the packed tarballs in an empty folder, no native builds, and track install
   size, startup time and idle memory against budgets.
5. **Docs** someone can follow without reading the source.
6. **A release a maintainer can cut** by pushing a version tag, once npm access is added.

## Non-goals

- Publishing to npm, claiming names, or announcing anything.
- A docs website (static site generator, hosting). Docs are Markdown in the repo, readable on GitHub.
- Examples for other frameworks. Other frameworks loop over the blocks array, as the v1 design says.
- New CMS features. Bugs the example or the docs reveal get fixed; nothing else is added.

## It has failed if

- `npx powcket` from a packed tarball crashes, needs a native build, or needs anything besides Node.
- The example website and the CMS disagree on types without a type error (the v1 design's own failure test).
- A release could go out with the workspace's raw `.ts` source as the only entry point.
- The publish workflow could publish without someone deliberately pushing a version tag.

## What exists today

- All three packages point `exports` and `bin` at raw `.ts` source. Node refuses to strip types inside `node_modules`
  (checked on Node 24.22: `ERR_UNSUPPORTED_NODE_MODULES_TYPE_STRIPPING`), so they cannot work once installed. This is
  the main packaging change.
- `packages/server` already lists `files` and builds the admin in `prepack`. Each package has its own `LICENSE` and
  `license` field.
- The SDK has `/preview` (`previewKey`, `onPreviewChange`) and `/webhooks` (`readWebhook`). Block items are a union
  keyed on `type` (`packages/schema/src/infer.ts`, `BlockItem`). There is no React entry point.
- `examples/quickstart` is a Node script. There is no website example.
- CI runs checks on Ubuntu and Windows, e2e, real Postgres and S3 (MinIO). There is no packaging check.
- The README is 465 lines and covers everything in one file.
- `docs/measurements.md` proposes budgets of "ready in under 1 second" and "under 128 MB idle", and leaves install
  size open until packaging exists.

## Approaches

| Approach | Trade-off | Result |
|---|---|---|
| Compile each package to `dist/` (JavaScript and `.d.ts`) at pack time, keep the workspace on source | Installs work on any Node 24 and in any bundler; one build step per package | **Picked** |
| Publish `.ts` source and ask users to run with type stripping | No build; breaks inside `node_modules`, and bundlers would need extra config | Rejected: doesn't work |
| Bundle the server into one file | Smallest install; hides dependencies, harder to debug, and the admin is already separate | Rejected |

For the example website: **Next.js** (the v1 design names `examples/next-site`; it covers per-request reads, cached
pages refreshed by webhook, and a static listing in one app). For docs: **Markdown under `docs/`** with a short
README, over a docs website, because nothing needs to be hosted.

## Design

### 1. Packaging

- Each package builds with `tsc` into `dist/`: JavaScript plus `.d.ts` (and declaration maps), with relative `.ts`
  imports rewritten to `.js`.
- Installs use `dist/`. The workspace keeps running from source, so `pnpm check`, the tests and `node
  examples/quickstart/main.ts` don't need a build. How to point the two at different files (`publishConfig`
  overrides, conditional exports, or a pack-time rewrite) is the builder's call, as long as a packed tarball contains
  no `exports`, `bin` or `types` entry pointing at `.ts`.
- `powcket`'s `bin` points at the compiled CLI, with a `#!/usr/bin/env node` line, and it still needs only Node 24.
  `powcket --version` reads its own `package.json`, which must still resolve from `dist/`.
- `files` lists only what installs need: `dist`, the built `admin` (for `powcket`), `LICENSE`, `README.md`. Tests and
  source stay out.
- Workspace dependencies (`workspace:*`) become the real version in the tarball, which pnpm does when packing.
- `@powcket/schema` and `@powcket/sdk` stay MIT and must never import AGPL code, in source or in `dist/`. The existing
  boundaries test keeps covering it.
- Every package gets `repository`, `homepage`, `bugs`, `keywords` and `engines: { node: ">=24" }`.

### 2. `<Blocks>` in `@powcket/sdk/react`

```tsx
<Blocks value={page.body} components={{ hero: Hero, latestNews: LatestNews }} />
```

- `components` has one key per block type the field allows. A missing key is a type error. Each component gets that
  block's fields as props, typed from the schema.
- A block type the site doesn't know yet (the CMS is ahead of the deployed site) is skipped, with a `console.warn` in
  development only. It never crashes the page.
- React is an optional peer dependency (`peerDependenciesMeta`), so the SDK still has no runtime dependencies for
  non-React users. It works in React Server Components and client components, so it uses no hooks.
- Type tests in the existing `*.test-d.ts` style cover the missing-component error, the props types, and a `null`
  field.

### 3. Example website, `examples/next-site`

A small Next.js app (App Router), MIT licensed, with its own `powcket.schema.ts`:

- **Collections:** News (title, slug, summary, cover, body, publishedAt) and Whitepapers (title, slug, summary, a PDF
  file, category select). A `pages` collection with a `body` blocks field.
- **Blocks:** `hero`, `richText`, `latestNews` (with a `limit` field, whose component runs the query), and one more
  simple block.
- **Pages:** the home page built from blocks, a News listing and article page, a Whitepapers listing that filters by
  category.
- **Freshness:** listing pages are cached. A webhook route (`readWebhook`) revalidates the affected paths on publish,
  update, unpublish and delete.
- **Live preview:** pages read drafts when given a preview key (`previewKey`), and refresh through
  `onPreviewChange`.
- **Setup:** a README with the few steps (start powcket on the schema, create a token, set two environment variables,
  run the site) and a seed script that creates a little content, so the site isn't empty on first run.
- In the workspace it uses the packages from source. It doesn't assume a published version.

### 4. End to end

A Playwright spec covers the v1 design's end-to-end story against the example. It runs the example from the
workspace source, in the existing Ubuntu `e2e` job. The packed tarballs are proven separately by the packaging check
below, with a one-file website (my call: running Next from the tarballs too would double the CI job for little
extra proof, since both paths type-check the same SDK).

- run `powcket dev`, add a field by clicking, and check that the site type-checks with it
- edit a draft, see it in the preview, publish it, and see it live
- build a page from blocks, reorder them, and check the site matches
- publish a news entry and check that it appears in the cached listing and the "latest news" block without editing
  either

### 5. CI: the packaging check

A new job, on Ubuntu and Windows:

- pack all three packages and install the tarballs in an empty folder
- fail if any dependency runs an install script or builds native code
- run `npx powcket --version`, then start the server and check `/api/health`
- type-check a one-file website that imports `@powcket/sdk`, `@powcket/sdk/react` and a schema
- record install size, time to ready and idle memory, and fail over budget

Budgets (decided by you): measured on the CI runners themselves, per operating system, and set from those first
measurements with room to spare, for time to ready, idle memory and install size. They catch growth from here on;
128 MB is not a hard target. Time to ready counts from process start, as in `docs/measurements.md`, not `npx`
resolution. The method and the numbers are recorded in `docs/measurements.md`, replacing its "Proposed budgets".

The artifact uploads in CI get `retention-days`, so they don't fill the account's storage again.

### 6. Docs

- **README:** what powcket is, a 60-second start (`npx powcket dev`, then the SDK), links to the docs, and the
  licence. Short enough to read on the npm page.
- **`docs/`:** getting started, the schema file, changing content types, editing content, files, the SDK (with blocks
  and `<Blocks>`), preview, webhooks, accounts and tokens, hosting and deploying, and upgrading. Most of it moves from
  today's README.
- Each package gets its own short README for npm, linking back.
- `CHANGELOG.md` with a `0.1.0` entry listing what v1 contains.
- `CONTRIBUTING.md`: how to run the checks. It notes that outside contributions wait for the CLA decision the v1
  design raised.

### 7. Release workflow

- All three packages move to `0.1.0` and are released together, with the same version.
- `.github/workflows/release.yml` runs only on a pushed `v*` tag. It checks that the tag matches the package versions,
  runs every CI job (Ubuntu and Windows checks, e2e, Postgres, S3 and the packaging check) by calling `ci.yml` as a
  reusable workflow, so the two can't drift apart, then packs and publishes with npm provenance (`--provenance`) from
  a job that needs all of them (my call: a release is the one time a red Postgres or Windows run must block).
- It reads npm access from a repository secret, or uses npm trusted publishing. Neither exists yet, so the workflow
  can't publish until you add one.
- `docs/releasing.md` lists the steps: check the npm names, set up access, bump versions, update the changelog, tag,
  push.

## Constraints

- Node 24 or newer, pnpm, and nothing else to run (no Docker, Redis or native compilation).
- Licences as in the v1 design: AGPL-3.0 for `powcket` and the admin; MIT for `@powcket/sdk`, `@powcket/schema` and the
  example.
- Docs and copy follow the project's voice: sentence case, plain verbs, no marketing.
- No personal details in the example, docs or tests. Use placeholder names.

## Left to the builder

- The exact build mechanics for `dist/` (see Packaging).
- Next.js and React versions (latest stable that works on Node 24), and the example's styling, kept small.
- The fourth block type, and the seed content.
- How the packaging check measures install size and memory, as long as it's the same method each run.
