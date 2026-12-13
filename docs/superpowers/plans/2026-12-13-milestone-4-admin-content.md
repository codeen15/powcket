# Milestone 4: Admin, Content Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Editors log in, find, edit and publish content (including pages built from blocks) in a browser admin served by the powcket server, and two people editing one entry are warned instead of overwriting each other.

**Architecture:** The server gains version checks on save and publish, records who last saved, reports each draft's published version, filters by status, and serves a static admin at `/admin`. The admin is a React app in `apps/admin`, built by Vite into `packages/server/admin/`. It talks to the existing REST API through a small client of its own, keeps each editor's changes in a pure autosave state machine, and renders one input per field type.

**Tech Stack:** As milestone 3, plus in `apps/admin`: React, Vite, TanStack Router and Query, Tailwind (v4, CSS-first), shadcn/ui (copied in), `@phosphor-icons/react`, Tiptap, `@dnd-kit/core` and `@dnd-kit/sortable`, `@fontsource-variable/archivo`, `@fontsource-variable/jetbrains-mono`. Tests: Vitest with jsdom and Testing Library, Playwright with `@axe-core/playwright`. Install the latest versions with `pnpm add`. None of them go into `packages/server`'s dependencies.

**Spec:** `docs/superpowers/specs/2026-12-13-milestone-4-admin-content-design.md`, on top of `docs/superpowers/specs/2026-12-12-powcket-v1-design.md`. Mockups: `docs/superpowers/mockups/2026-12-13-admin-editor-and-builder.html` and direction A in `docs/superpowers/mockups/2026-12-13-admin-list-directions.html`.

## Global Constraints

- All constraints from the earlier plans still apply.
- Node >=24. Installing `powcket` needs no build step and no native dependencies. The built admin ships in the package.
- The admin makes no request to any other site: fonts, icons and scripts are bundled.
- Components use tokens from `apps/admin/src/styles/tokens.css` only, never raw colour, spacing, radius or type values.
- WCAG AA contrast in light and dark, full keyboard use (including reordering blocks), visible focus, and reduced motion respected. Status is never shown by colour alone.
- `apps/admin` is AGPL-3.0. `@powcket/schema` and `@powcket/sdk` stay MIT and never import from AGPL packages.
- Copy is sentence case with plain verbs. An action keeps its name through the flow ("Publish" gives "Published").
- Exact values from the spec: autosave 800 ms after the last change, search 250 ms after typing stops, 25 entries per page, block Undo for 8 seconds, slug retries up to `-20`.
- Every new or changed API route is tested against every role and token scope (extend `packages/server/test/permissions.test.ts`).

## Decisions this plan adds to the spec

- **Entries expose `version`.** The API never returned it, and the editor needs it. Every entry gets `version`. Draft entries also get `publishedVersion` and `updatedBy`. `updatedBy` and `publishedVersion` become reserved field names, as `version` already is.
- **The expected version goes in the body as `version`.** No schema field can be named `version`, so it can't collide. `PATCH` takes `{ ...values, version? }`. `POST …/publish` takes `{ version? }` and accepts an empty body as before.
- **`stale` answers carry details:** `{ error: { code: "stale", message, issues: [], version, updatedBy } }`.
- **The status filter is a query option, `status`,** with values `"unpublished"`, `"published"` or `"changed"`. It is only valid with `stage: "draft"`.
- **`updatedBy` is stored as text,** `"user:<id>"` or `"token:<id>"`, in a nullable `updatedBy` column.

## Review Focus

1. **The schema changes while the editor is open** (`powcket dev` reloads after a field is removed or renamed): the editor drops changes to fields that no longer exist, says which, and keeps saving the rest. It must not loop on `invalid` answers. Tested in Task 14.
2. **The session ends mid-edit** (logged out in another tab, or the session expires): autosave gets `unauthorized`. Pending changes stay in memory, a dialog asks the person to log in again, and saving resumes afterwards without losing anything. Tested in Task 14.
3. **The server is briefly unreachable** (dev server restarting): a failed save shows "Not saved" with Retry. It retries on its own after 2, 4 and 8 seconds, then waits for Retry. Changes made meanwhile are kept. Tested in Task 14.
4. **The same person has the entry open in two tabs:** the conflict banner says "You saved this entry in another tab" instead of naming a stranger. Tested in Task 15.
5. **Entries without a title** (empty or missing title field): the list, breadcrumb, relation picker and bulk failure list show "Untitled" in muted text, never an empty cell. Tested in Task 9.

## File Structure

```
packages/schema/src/parse.ts            reserve updatedBy, publishedVersion
packages/schema/src/infer.ts            System gains version; draft entries gain publishedVersion, updatedBy
packages/sdk/src/client.ts              publish and update pass an optional version through (types only change)
packages/server/src/errors.ts           ApiError gains `extra`
packages/server/src/db/tables.ts        createEntity adds the updatedBy column
packages/server/src/migrate/upgrade.ts  upgradeTables: system columns for tables made by older versions
packages/server/src/migrate/apply.ts    calls upgradeTables
packages/server/src/content/store.ts    WriteOptions (version, by), publishedVersion, updatedBy
packages/server/src/content/codec.ts    version in entries
packages/server/src/content/query.ts    status option
packages/server/src/content/actors.ts   names for updatedBy values
packages/server/src/api/content.ts      passes version and access to the store
packages/server/src/api/admin.ts        serves the built admin
packages/server/src/cli/start.ts        join link in the startup message
packages/server/src/cli/invite.ts       join link when the address is known
packages/server/admin/                  build output, not committed

apps/admin/
  index.html, vite.config.ts, tsconfig.json, package.json, LICENSE
  src/main.tsx                          router, query client, theme
  src/styles/tokens.css                 Field kit tokens, light and dark
  src/styles/app.css                    Tailwind entry, maps theme to tokens
  src/theme.ts                          theme choice, applied before first paint
  src/api/client.ts                     fetch wrapper, ApiFailure
  src/api/content.ts                    typed calls for entries, schema and auth
  src/schema/                           useSchema, titleOf, labelOf, statusOf
  src/components/ui/                    shadcn components, restyled
  src/components/                       Key, StatusLabel, SaveState, EntityIcon, Shell
  src/routes/                           login, join, list, editor, content-types placeholder
  src/fields/                           one input per field type, registry, FieldShell
  src/blocks/                           block editor
  src/editor/autosave.ts                pure autosave state machine
  src/editor/useEntryEditor.ts          binds autosave to React and the API
  test/                                 Vitest component and unit tests
  e2e/                                  Playwright tests, test schema, global setup
```

---

### Task 1: Reserve system names and expose `version`

**Files:**
- Modify: `packages/schema/src/parse.ts`, `packages/schema/src/infer.ts`, `packages/server/src/content/codec.ts`
- Test: `packages/schema/test/parse.test.ts`, `packages/schema/test/infer.test-d.ts`, `packages/server/test/store.test.ts`

**Interfaces:**
- Produces: `System = { id: string; version: number; createdAt: string; updatedAt: string; publishedAt: string | null }`. `DraftSystem = { publishedVersion: number | null; updatedBy: UpdatedBy | null }`, with `UpdatedBy = { kind: "user" | "token"; name: string }`, exported from `@powcket/schema`. `Entry<S, E, "draft">` includes `DraftSystem`, and `Entry<S, E, "published">` doesn't. Task 3 and Task 4 fill the draft values in.

- [ ] **Step 1: Write the failing tests**

```ts
// parse.test.ts
it.each(["updatedBy", "publishedVersion"])("rejects the reserved field name %s", (name) => {
  expect(() => parseSchema({ collections: { posts: { fields: { [name]: { type: "text" } } } } })).toThrow(/reserved name/)
})
// infer.test-d.ts
expectTypeOf<Entry<S, S["collections"]["posts"]>["version"]>().toEqualTypeOf<number>()
expectTypeOf<Entry<S, S["collections"]["posts"], "draft">["updatedBy"]>().toEqualTypeOf<UpdatedBy | null>()
// @ts-expect-error published entries don't say who saved
type _ = Entry<S, S["collections"]["posts"]>["updatedBy"]
// store.test.ts (describeEachDb)
it("returns the version, which goes up on each change and is copied on publish", async () => {
  const created = await store.create("posts", { title: "A" })
  expect(created.version).toBe(1)
  expect((await store.update("posts", created.id, { title: "B" })).version).toBe(2)
  expect((await store.publish("posts", created.id)).version).toBe(2)
})
```

- [ ] **Step 2: Run the tests to see them fail:** `pnpm vitest run packages/schema packages/server/test/store.test.ts` and `pnpm typecheck`. Expect failures on all three.
- [ ] **Step 3: Implement.** Add both names to `SYSTEM_FIELDS` in `parse.ts`. Add `version` to `System` and the draft-only types in `infer.ts`. Add `version: row.version` to the entry in `fromRow`, as a number (Postgres may return it as text).
- [ ] **Step 4: Run all tests and the type check:** `pnpm check`. Expect PASS. Fix any SDK type test that lists entry keys exactly.
- [ ] **Step 5: Commit:** `feat(schema): reserve system names and return versions`

### Task 2: Upgrade older tables and add the `updatedBy` column

**Files:**
- Create: `packages/server/src/migrate/upgrade.ts`
- Modify: `packages/server/src/db/tables.ts`, `packages/server/src/migrate/apply.ts`
- Test: `packages/server/test/migrate.test.ts`

**Interfaces:**
- Produces: `upgradeTables(trx: Kysely<any>, kind: Db["kind"], schema: ParsedSchema | null): Promise<string[]>`. It adds every missing system column (for now only `updatedBy`, nullable text) to each entity table in `schema`, which is the newest revision's schema. It returns the names of the tables it changed. A list `SYSTEM_UPGRADES: { column: string; type: "text" }[]` in `upgrade.ts` is the one place later milestones add to. `createEntity` adds the same columns to new tables.

- [ ] **Step 1: Write the failing tests** (in `describeEachDb`)

```ts
it("adds updatedBy to tables made before it existed, keeping their content", async () => {
  const db = await open()
  await applySchema(db, blogSchema, { source: "file" })
  const store = createStore(db, parseSchema(blogSchema))
  await store.create("posts", { title: "Kept" })
  await db.kysely.schema.alterTable("posts").dropColumn("updatedBy").execute() // what milestone 3 made
  await applySchema(db, blogSchema, { source: "file" }) // nothing to change in the schema itself
  expect(await columnNames(db, "posts")).toContain("updatedBy")
  expect((await store.find("posts", { stage: "draft" }))[0]!.title).toBe("Kept")
})
it("leaves tables powcket didn't create alone", async () => { /* create table "posts" by hand, apply: still throws the existing "not created by powcket" error and has no updatedBy */ })
```

Add `columnNames(db, table)` to `test/databases.ts` if no helper exists (SQLite `pragma table_info`, Postgres `information_schema.columns`).

- [ ] **Step 2: Run them:** `pnpm vitest run packages/server/test/migrate.test.ts`. Expect FAIL.
- [ ] **Step 3: Implement.** Call `upgradeTables(trx, db.kind, from)` in `applySchema` right after `lockSchema`, before the `isCurrent` return, so it runs on every start. `from` is the parsed schema of the newest revision (null for a new database, which needs nothing). Add the column in `createEntity`.
- [ ] **Step 4: Run all server tests:** `pnpm vitest run packages/server`. Expect PASS.
- [ ] **Step 5: Commit:** `feat(server): add system columns to older tables`

### Task 3: Version checks and who saved

**Files:**
- Create: `packages/server/src/content/actors.ts`
- Modify: `packages/server/src/errors.ts`, `packages/server/src/api/app.ts` (onError), `packages/server/src/content/store.ts`, `packages/server/src/content/codec.ts`, `packages/server/src/api/content.ts`, `packages/server/src/auth/tables.ts` (export the table names), `packages/sdk/src/client.ts`
- Test: `packages/server/test/store.test.ts`, `packages/server/test/api.test.ts`, `packages/server/test/permissions.test.ts`, `packages/sdk/test/client.test.ts`

**Interfaces:**
- Consumes: the `updatedBy` column (Task 2), `Access` from `auth/permissions.ts`.
- Produces:
  - `type Actor = { kind: "user" | "token"; id: string }` and `type WriteOptions = { by?: Actor | null; version?: number }` in `store.ts`.
  - `create(entity, input, options?)`, `update(entity, id, input, options?)`, `updateSingleton(name, input, options?)`, `publish(entity, id, options?)` and `unpublish(entity, id, options?)` take `WriteOptions`. `version` is honoured by `update`, `updateSingleton` and `publish`. `by` is recorded by all five. Omitted means unchanged behaviour and `updatedBy` set to `null`.
  - `new ApiError(code, message, issues?, extra?: Record<string, unknown>)`. `extra` is spread into the `error` object of the answer.
  - `ErrorCode` gains `stale` (409).
  - `namesOf(trx, values: string[]): Promise<Map<string, UpdatedBy>>` in `actors.ts`, used to turn stored `updatedBy` values into `{ kind, name }`. A removed user or token is missing from the map, which gives `null`.
  - Draft entries include `updatedBy: UpdatedBy | null`.
  - The SDK's `update` and `publish` accept an optional `{ version }` as their last argument and send it in the body. No other SDK change.

- [ ] **Step 1: Write the failing store tests** (in `describeEachDb`)

```ts
it("refuses a save based on an old version and writes nothing", async () => {
  const { id } = await store.create("posts", { title: "A" })
  await store.update("posts", id, { title: "B" }, { version: 1 })
  const error = await store.update("posts", id, { title: "C" }, { version: 1 }).catch((e) => e)
  expect(error).toMatchObject({ code: "stale", status: 409, extra: { version: 2 } })
  expect((await store.find("posts", { stage: "draft" }))[0]!.title).toBe("B")
})
it("refuses to publish a version that isn't the latest draft", async () => { /* update to v2, publish with version 1: stale, nothing published */ })
it("accepts version 0 for a singleton that has no draft yet", async () => {
  expect((await store.updateSingleton("settings", { siteName: "X" }, { version: 0 })).version).toBe(1)
})
it("records who saved and names them in draft answers", async () => {
  const user = await auth.join({ code: setupCode, email: "a@example.com", name: "Aisyah", password: "long password" })
  const { id } = await store.create("posts", { title: "A" }, { by: { kind: "user", id: user.user.id } })
  expect((await store.find("posts", { stage: "draft" }))[0]!.updatedBy).toEqual({ kind: "user", name: "Aisyah" })
  expect((await store.find("posts", {}))).toEqual([]) // not published; published reads never include updatedBy
})
it("names a removed user as null", async () => { /* save as a user, remove the user, updatedBy is null */ })
it("puts who saved into stale answers", async () => { /* stale error extra.updatedBy equals { kind: "token", name } */ })
```

- [ ] **Step 2: Write the failing API tests** in `api.test.ts`: a `PATCH` with `{ title: "C", version: 1 }` after another save returns 409 with `error.code === "stale"`, `error.version === 2` and `error.updatedBy`. `POST …/publish` with `{}` as the body, and with no body at all, still works. `POST …/publish` with `{ version: 1 }` after a newer save returns 409. A `PATCH` with `"version": "2"` (text) returns 422 `invalid`. In `permissions.test.ts`, add the versioned `PATCH` and `publish` calls to the route table, so they're checked against every role and scope.
- [ ] **Step 3: Run them:** `pnpm vitest run packages/server`. Expect FAIL.
- [ ] **Step 4: Implement.** In `updateDraft` and `publish`, compare `version` with the locked row's version inside the transaction, before validating, and throw `stale` with `extra: { version, updatedBy }`. The message is "Someone else saved this entry since version N". Read `version` off the body in `api/content.ts` and pass the rest as values, rejecting a non-integer with `invalid` on path `version`. Pass `by` from `c.get("access")` (`{ kind, id }`). Parse the publish body only when it isn't empty. In `fromRow`, take a third argument for the names map, and add `updatedBy` only for draft rows.
- [ ] **Step 5: Run the SDK test** for passing `{ version }` through, then everything: `pnpm check`. Expect PASS.
- [ ] **Step 6: Commit:** `feat(server): check versions on save and publish, and record who saved`

### Task 4: Published version and status filter

**Files:**
- Modify: `packages/server/src/content/store.ts`, `packages/server/src/content/query.ts`, `packages/server/src/content/codec.ts`
- Test: `packages/server/test/query.test.ts`, `packages/server/test/store.test.ts`

**Interfaces:**
- Produces: draft entries include `publishedVersion: number | null`. `Query` gains `status: "unpublished" | "published" | "changed" | undefined`. `parseQuery` accepts the `status` key only with `stage: "draft"`, and otherwise throws `bad_query` with "status only works with stage: \"draft\"". `find` and `count` both apply it.

- [ ] **Step 1: Write the failing tests** (in `describeEachDb`)

```ts
it("reports the published version on drafts", async () => {
  const { id } = await store.create("posts", { title: "A" })
  expect((await draftOf(id)).publishedVersion).toBeNull()
  await store.publish("posts", id)
  expect((await draftOf(id)).publishedVersion).toBe(1)
  await store.update("posts", id, { title: "B" })
  expect(await draftOf(id)).toMatchObject({ version: 2, publishedVersion: 1 })
})
it.each([["unpublished", ["draft only", "unpublished again"]], ["published", ["live"]], ["changed", ["edited"]]])(
  "filters drafts by status %s, and counts agree", async (status, titles) => {
    await seedStatuses() // one entry in each state, with those titles
    expect((await store.find("posts", { stage: "draft", status })).map((e) => e.title).sort()).toEqual(titles.sort())
    expect(await store.count("posts", { stage: "draft", status })).toBe(titles.length)
  })
it("refuses status without stage draft", async () => { /* bad_query */ })
```

- [ ] **Step 2: Run them:** `pnpm vitest run packages/server/test/store.test.ts packages/server/test/query.test.ts`. Expect FAIL.
- [ ] **Step 3: Implement.** For draft reads, select `publishedVersion` with a correlated subquery on the same table (`stage = 'published'` and the same id). Statuses: `unpublished` means the draft's `publishedAt` is null. `published` means the subquery equals `version`. `changed` means the subquery is less than `version`. Put the condition in one helper that `find` and `count` both use.
- [ ] **Step 4: Run all tests:** `pnpm check`. Expect PASS.
- [ ] **Step 5: Commit:** `feat(server): report published versions and filter by status`

### Task 5: Serve the admin

**Files:**
- Create: `packages/server/src/api/admin.ts`
- Modify: `packages/server/src/api/app.ts`, `packages/server/package.json` (`files`, `prepack`), `.gitignore` (`packages/server/admin`)
- Test: `packages/server/test/admin.test.ts`

**Interfaces:**
- Produces: `addAdminRoutes(app: Hono<Env>, dir: string): void`. `AppOptions` gains `adminDir?: string`, which defaults to `fileURLToPath(new URL("../../admin/", import.meta.url))`. Routes: `GET /` redirects (302) to `/admin/`. `GET /admin` and `/admin/*` serve the file if it exists under `dir`, and otherwise `index.html`.

- [ ] **Step 1: Write the failing tests** against `createApp` with a temp `adminDir` holding `index.html` and `assets/app-abc123.js`

```ts
it("serves hashed assets for a year and pages with no-store", async () => {
  const asset = await app.request("/admin/assets/app-abc123.js")
  expect(asset.headers.get("cache-control")).toBe("public, max-age=31536000, immutable")
  const page = await app.request("/admin/c/posts/123")
  expect(await page.text()).toContain("<div id=\"root\">")
  expect(page.headers.get("cache-control")).toBe("no-store")
})
it("sends the security headers on pages", async () => {
  const page = await app.request("/admin/")
  expect(page.headers.get("content-security-policy")).toContain("default-src 'self'")
  expect(page.headers.get("x-frame-options")).toBe("DENY")
  expect(page.headers.get("referrer-policy")).toBe("same-origin")
})
it("redirects / to /admin/", async () => { /* 302, location /admin/ */ })
it("refuses paths that leave the admin folder", async () => { /* /admin/..%2f..%2fpackage.json and /admin/../x give index.html or 404, never the file */ })
it("explains how to build the admin when it's missing", async () => { /* adminDir without index.html: 503 text that contains "pnpm --filter admin build" */ })
it("leaves the API alone", async () => { /* /api/unknown still gives the JSON not_found */ })
```

- [ ] **Step 2: Run them:** `pnpm vitest run packages/server/test/admin.test.ts`. Expect FAIL.
- [ ] **Step 3: Implement.** Use `node:fs/promises` and resolve each path inside `dir`, refusing anything that resolves outside it. Set `Content-Type` from the extension (html, js, css, svg, woff2, png, ico, json). Only files under `assets/` get the year-long cache. Pages get CSP `default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'`. Add `"files": ["src", "admin", "LICENSE"]` and `"prepack": "pnpm --filter admin build"` to the server's `package.json`.
- [ ] **Step 4: Run all tests:** `pnpm check`. Expect PASS.
- [ ] **Step 5: Commit:** `feat(server): serve the admin`

### Task 6: Join links

**Files:**
- Modify: `packages/server/src/cli/start.ts` (`describeAccess`), `packages/server/src/cli/invite.ts`, `packages/server/src/cli.ts` (`--url` for invite, help text)
- Test: `packages/server/test/cli.test.ts`

**Interfaces:**
- Produces: `joinLink(base: string, code: string): string`, returning `${base}/admin/join?code=${encodeURIComponent(code)}`, exported from `cli/output.ts`.

- [ ] **Step 1: Write the failing tests:** `dev` and `start` print `Open this link to create the owner account:\n  <url>/admin/join?code=…` followed by `Or enter this code: <code>`. With `--public-url`, the link uses that address. `invite --url https://cms.example.com` prints the link and the code. `invite` with `POWCKET_PUBLIC_URL` set does the same. `invite` with neither prints only the code, as today.
- [ ] **Step 2: Run them:** `pnpm vitest run packages/server/test/cli.test.ts`. Expect FAIL.
- [ ] **Step 3: Implement** the messages and the `--url` option for `invite`, using the existing `readServerUrl`.
- [ ] **Step 4: Run all tests:** `pnpm check`. Expect PASS.
- [ ] **Step 5: Commit:** `feat(server): print join links`

### Task 7: Admin app, tokens and theme

**Files:**
- Create: `apps/admin/{package.json,LICENSE,index.html,vite.config.ts,tsconfig.json}`, `apps/admin/src/main.tsx`, `apps/admin/src/styles/{tokens.css,app.css}`, `apps/admin/src/theme.ts`, `apps/admin/src/components/Key.tsx`, `apps/admin/test/setup.ts`
- Modify: `vitest.config.ts` (projects), root `package.json` (scripts), `.github/workflows/ci.yml`
- Test: `apps/admin/test/theme.test.ts`, `apps/admin/test/tokens.test.ts`

**Interfaces:**
- Produces:
  - `apps/admin` is named `admin`, private, with scripts `dev`, `build` and `typecheck`. Vite uses `base: "/admin/"` and `build.outDir: "../../packages/server/admin"` with `emptyOutDir`. The dev server proxies `/api` to `http://127.0.0.1:${POWCKET_PORT ?? 4400}`.
  - `type ThemeChoice = "system" | "light" | "dark"`. `readTheme(): ThemeChoice`, `saveTheme(choice): void` and `applyTheme(choice, prefersDark: boolean): void` set `data-theme="light" | "dark"` on `<html>`. `public/theme-init.js`, loaded by a plain `<script>` in the `<head>` of `index.html` (the CSP forbids inline scripts), applies the saved choice before first paint.
  - `tokens.css` defines the Field kit variables from the mockup (`--body`, `--surface`, `--surface-2`, `--surface-3`, `--text`, `--muted`, `--line`, `--line-soft`, `--line-strong`, `--edge`, `--accent`, `--accent-edge`, `--accent-text`, `--accent-soft`, `--on-accent`, `--ok`, `--ok-soft`, `--warn`, `--warn-soft`, `--warn-text`, `--danger`, `--focus`) for `[data-theme=light]` and `[data-theme=dark]`. It also defines spacing, radius (`--r-sm: 6px`, `--r-md: 9px`), type (`--fs: 13px`, Archivo with `"wdth" 96`) and motion (`--press: 80ms`, zero under `prefers-reduced-motion`). `app.css` maps Tailwind's theme to these with `@theme`, and imports `@fontsource-variable/archivo` and `@fontsource-variable/jetbrains-mono` so the fonts are bundled.
  - `<Key variant="default" | "primary" | "ghost" | "danger" size="md" | "sm" icon?>` is the button with the 2px bottom edge that moves down when pressed.
  - The root `typecheck` script becomes `tsc -p . && tsc -p apps/admin`. Add a root `build` script, `pnpm --filter admin build`. Vitest `projects` add `apps/admin` with `environment: "jsdom"` and `include: ["apps/admin/test/**/*.test.{ts,tsx}"]`. In CI, the `check` job runs `pnpm build` before `pnpm check`.

- [ ] **Step 1: Write the failing tests**

```ts
// tokens.test.ts: parses tokens.css and checks WCAG AA (4.5:1 text, 3:1 large text and control edges)
const PAIRS = [["text", "surface"], ["text", "body"], ["muted", "surface"], ["muted", "surface-2"], ["accent-text", "surface"],
  ["on-accent", "accent"], ["warn-text", "warn-soft"], ["danger", "surface"], ["focus", "surface"]] as const
it.each(["light", "dark"])("meets AA in %s", (theme) => {
  for (const [fg, bg] of PAIRS) expect(contrast(tokens[theme][fg], tokens[theme][bg]), `${fg} on ${bg}`).toBeGreaterThanOrEqual(fg === "focus" ? 3 : 4.5)
})
// theme.test.ts
it("follows the system until a choice is saved", () => { applyTheme(readTheme(), true); expect(document.documentElement.dataset.theme).toBe("dark") })
it("keeps a saved choice", () => { saveTheme("light"); applyTheme(readTheme(), true); expect(document.documentElement.dataset.theme).toBe("light") })
```

- [ ] **Step 2: Run them:** `pnpm vitest run --project admin`. Expect FAIL.
- [ ] **Step 3: Implement** the scaffold, tokens, theme and `Key`. Adjust any mockup colour that fails the contrast test, keeping its hue. `main.tsx` renders an empty router for now.
- [ ] **Step 4: Check the build:** run `pnpm build`, then `pnpm check`. Expect `packages/server/admin/index.html` and hashed files under `assets/`, and PASS. Start `powcket dev` in `examples/quickstart` and open `/admin/`: the page loads with no console errors and no requests to other sites.
- [ ] **Step 5: Commit:** `feat(admin): add the admin app with tokens and themes`

### Task 8: API client, login and join

**Files:**
- Create: `apps/admin/src/api/{client.ts,content.ts}`, `apps/admin/src/routes/{root.tsx,login.tsx,join.tsx}`, `apps/admin/src/router.ts`
- Test: `apps/admin/test/client.test.ts`, `apps/admin/test/login.test.tsx`, `apps/admin/test/join.test.tsx`

**Interfaces:**
- Produces:
  - `class ApiFailure extends Error { code: string; status: number; issues: { path: string; message: string }[]; extra: Record<string, unknown> }`.
  - `api<T>(method: "GET" | "POST" | "PATCH" | "DELETE", path: string, body?: unknown): Promise<T>` returns `data`, sends JSON, and throws `ApiFailure`. On `unauthorized` it calls the handler set with `onUnauthorized(fn)`.
  - In `content.ts`:
    - `getAuth()`, `login(email, password)`, `join({ code, email, name, password })` and `logout()`;
    - `getSchema()`;
    - `findEntries(collection, query)`, `countEntries(collection, query)`, `getEntry(collection, id)` (draft, by `where: { id }`), `getSingleton(name)` (draft);
    - `createEntry(collection, values)`, `saveEntry(target, values, version)`, `publishEntry(target, version?)`, `unpublishEntry(target)`, `deleteEntry(collection, id)`.
  - `type Target = { kind: "collection"; name: string; id: string } | { kind: "singleton"; name: string }`. Draft reads always send `stage: "draft"`.
  - Routes: `/admin/login?next=…`, `/admin/join?code=…`. The root route loads `getAuth()`. With no user, it redirects to login, or to join when `needsSetup` and a `code` is present.

- [ ] **Step 1: Write the failing tests:**
  - The client turns `{ error: { code: "stale", message, issues: [], version: 3 } }` into `ApiFailure` with `extra.version === 3`.
  - It calls the unauthorized handler on 401 and not on 403.
  - It sends `content-type: application/json` on writes.
  - Login shows "The email or the password is wrong" from the server's answer, and the rate-limit message as given.
  - With `needsSetup`, login says "This server has no owner yet. Find the setup code in the terminal where powcket is running, then join." with a link to Join.
  - Join fills the code from `?code=`, submits all four fields, and lands on the first collection.
- [ ] **Step 2: Run them:** `pnpm vitest run --project admin`. Expect FAIL.
- [ ] **Step 3: Implement** the client, the calls, the router and the two screens, using shadcn `input`, `label` and `form` restyled with tokens. After login, go to `next` only if it starts with `/admin/`.
- [ ] **Step 4: Run them:** `pnpm vitest run --project admin`. Expect PASS.
- [ ] **Step 5: Commit:** `feat(admin): log in and join`

### Task 9: Shell, schema and titles

**Files:**
- Create: `apps/admin/src/schema/{useSchema.ts,title.ts,label.ts,status.ts}`, `apps/admin/src/components/{Shell.tsx,EntityIcon.tsx,StatusLabel.tsx,AccountMenu.tsx}`, `apps/admin/src/routes/content-types.tsx`
- Test: `apps/admin/test/schema-helpers.test.ts`, `apps/admin/test/shell.test.tsx`

**Interfaces:**
- Produces:
  - `useSchema(): SchemaDef`, a TanStack Query on `/api/schema` with `refetchOnWindowFocus: true`. `refreshSchema()` is exported for the editor to call after an `invalid` answer about an unknown field.
  - `titleField(entity: EntityDef): string | null` returns the first required `text`, then the first `text`, then the first `slug`, then `null`. `titleOf(entity, entry): string | null` returns `null` for empty or whitespace text. `<EntryTitle entity entry />` shows "Untitled" in muted text for `null`.
  - `labelOf(name: string): string` turns `publishedAt` into "Published at" and `seoTitle` into "Seo title".
  - `type Status = "draft" | "published" | "changed"`. `statusOf({ version, publishedVersion }): Status`.
  - `<StatusLabel status />` shows the dot and the label "Draft", "Published" or "Changed".
  - `<EntityIcon name? kind="collection" | "singleton" | "block" filled? />` falls back to `browsers`, `gear-six` and `cube` for unknown names. Defaults and the mockup's icons are imported individually. Any other name loads a lazy chunk with the full set.
  - The Shell shows collections and singletons in schema order, Media ("Soon", disabled), Content types (owners only), and the account menu (name, role, theme choice, Log out).

- [ ] **Step 1: Write the failing tests:**
  - `titleField` follows the priority above.
  - `titleOf` returns `null` for `"  "`.
  - `labelOf` handles the two examples.
  - `statusOf` covers all three states.
  - An unknown icon name renders the kind's default.
  - The Shell hides Content types for editors.
  - Each nav link has an accessible name, and the current one has `aria-current="page"`.
  - Review Focus 5: a list row, breadcrumb and picker option for an entry with an empty title render "Untitled".
- [ ] **Step 2: Run them:** `pnpm vitest run --project admin`. Expect FAIL.
- [ ] **Step 3: Implement.** The Content types page says: "The content type builder arrives in a later update. Until then, edit powcket.schema.ts. powcket dev applies each change."
- [ ] **Step 4: Run them:** `pnpm vitest run --project admin`. Expect PASS.
- [ ] **Step 5: Commit:** `feat(admin): add the shell, icons and title rules`

### Task 10: Entry list

**Files:**
- Create: `apps/admin/src/routes/list.tsx`, `apps/admin/src/list/{listQuery.ts,BulkBar.tsx,Filters.tsx}`
- Test: `apps/admin/test/list-query.test.ts`, `apps/admin/test/list.test.tsx`

**Interfaces:**
- Consumes: `findEntries`, `countEntries` and the publish, unpublish and delete calls (Task 8). `titleField`, `statusOf` and `StatusLabel` (Task 9).
- Produces:
  - `type ListParams = { q?: string; status?: "unpublished" | "published" | "changed"; sort?: string; page?: number } & Record<\`f.${string}\`, string>`, validated as the route's search params.
  - `listQuery(entity: EntityDef, params: ListParams): object` builds the API query: `stage: "draft"`, `where` (title `contains` q, select fields `eq`), `status`, `orderBy` (default `{ updatedAt: "desc" }`), `limit: 25`, `offset: (page - 1) * 25`.

- [ ] **Step 1: Write the failing tests**

```ts
it("builds the default query", () => {
  expect(listQuery(news, {})).toEqual({ stage: "draft", where: {}, orderBy: { updatedAt: "desc" }, limit: 25, offset: 0 })
})
it("combines search, a select filter, status and page", () => {
  expect(listQuery(news, { q: "fibre", "f.category": "Network", status: "changed", page: 3 })).toMatchObject({
    where: { title: { contains: "fibre" }, category: "Network" }, status: "changed", offset: 50 })
})
it("drops filters for fields that no longer exist", () => { /* "f.gone": "x" is ignored */ })
```

  Component tests (with a mocked `api`):
  - Columns show at most two select fields.
  - Typing in search sends one request 250 ms after the last key.
  - The empty collection shows "No entries yet" with a New entry button.
  - A search with no matches says "Nothing matches these filters" with Clear filters.
  - Selecting two entries shows Publish, Unpublish and Delete. Delete asks "Delete 2 entries? This can't be undone."
  - Bulk publish sends each entry's loaded version. One `stale` failure is listed as "Fibre rollout: changed by someone else. Open it to check." while the other succeeds.
  - Clicking the Title or Updated header sets `sort` in the address, and clicking again reverses it.
  - Clicking a row opens the editor. The Updated cell shows the time and the `updatedBy` name beneath it.
- [ ] **Step 2: Run them:** `pnpm vitest run --project admin`. Expect FAIL.
- [ ] **Step 3: Implement** the route at `/admin/c/$collection` with the toolbar, filters, table, paging ("1 to 25 of 48") and bulk bar, laid out like the mockup. Search, filters, sort and page live in the address.
- [ ] **Step 4: Run them:** `pnpm vitest run --project admin`. Expect PASS.
- [ ] **Step 5: Commit:** `feat(admin): list entries with search, filters and bulk actions`

### Task 11: Simple field inputs and the slug rule

**Files:**
- Create: `apps/admin/src/fields/{registry.tsx,FieldShell.tsx,TextInput.tsx,NumberInput.tsx,BooleanInput.tsx,DateInput.tsx,SelectInput.tsx,JsonInput.tsx,MediaInput.tsx,SlugInput.tsx,slug.ts,dates.ts}`
- Test: `apps/admin/test/fields.test.tsx`, `apps/admin/test/slug.test.ts`, `apps/admin/test/dates.test.ts`

**Interfaces:**
- Produces:
  - `type FieldProps<V> = { name: string; field: Field; value: V; onChange(value: V): void; issues: string[]; context: FieldContext }`, with `FieldContext = { entry: Record<string, unknown>; published: boolean; setFollowing(name: string, following: boolean): void; following: ReadonlySet<string> }`.
  - `fieldInput(type): ComponentType<FieldProps<any>>` comes from `registry.tsx`. Tasks 12, 13 and 16 register `richtext`, `relation` and `blocks`.
  - `<FieldShell label required issues>` wraps every input and ties the label and issues to it with `aria-describedby`.
  - `slugify(text): string` must give the same result as `slugify` in `@powcket/schema/validate`, imported from there (it's MIT and has no Node dependencies).
  - `followsSource(entry, field: SlugField, published: boolean, editedByHand: boolean): boolean`.
  - `toInputValue(iso: string | null): string` and `fromInputValue(local: string): string | null` convert between ISO and `datetime-local`, in the browser's timezone. `zoneName(): string` gives the timezone label, such as "Asia/Kuala_Lumpur".

- [ ] **Step 1: Write the failing tests:**
  - A slug follows the title while not edited and not published. It stops after a manual edit or once `published` is true. The link button turns following back on.
  - `fromInputValue("2026-12-13T00:00")` in `TZ=Asia/Kuala_Lumpur` gives `"2026-12-12T16:00:00.000Z"`, and `toInputValue` reverses it. Run with `process.env.TZ` set in the test file.
  - Choosing only a date fills `00:00`.
  - JSON shows "Not valid JSON: Unexpected token at line 2" and doesn't call `onChange` until valid.
  - Number sends `null` for empty.
  - Select offers an empty choice unless required.
  - Media shows the id, or "No file yet. The media library arrives in a later update."
  - The text area grows with content.
  - Every input has a label found by `getByLabelText(labelOf(name))`.
- [ ] **Step 2: Run them:** `pnpm vitest run --project admin`. Expect FAIL.
- [ ] **Step 3: Implement** the inputs with shadcn `input`, `textarea`, `switch` and `select`, restyled with tokens.
- [ ] **Step 4: Run them:** `pnpm vitest run --project admin`. Expect PASS.
- [ ] **Step 5: Commit:** `feat(admin): add inputs for simple fields`

### Task 12: Rich text

**Files:**
- Create: `apps/admin/src/fields/RichTextInput.tsx`
- Test: `apps/admin/test/richtext.test.tsx`

**Interfaces:**
- Consumes: `FieldProps` and the registry (Task 11).
- Produces: registers `richtext`. The value is the Tiptap document JSON (`{ type: "doc", content }`). `null` means empty.

- [ ] **Step 1: Write the failing tests:**
  - The toolbar has buttons with accessible names: Bold, Italic, Link, Heading 2, Heading 3, Bulleted list, Numbered list and Quote. Each has `aria-pressed` reflecting the selection.
  - Typing gives a `doc`.
  - Pasting HTML with a table, an image and `<span style>` keeps only paragraphs, the allowed marks and the allowed nodes.
  - An empty editor sends `null`.
  - Link only accepts `http:`, `https:`, `mailto:` and paths starting with `/`.
- [ ] **Step 2: Run them:** `pnpm vitest run --project admin`. Expect FAIL.
- [ ] **Step 3: Implement** with `@tiptap/react` and `@tiptap/starter-kit`, configured down to these nodes and marks, plus `@tiptap/extension-link`. Toolbar keys use `Key` with `size="sm"`.
- [ ] **Step 4: Run them:** `pnpm vitest run --project admin`. Expect PASS.
- [ ] **Step 5: Commit:** `feat(admin): add rich text`

### Task 13: Relation inputs

**Files:**
- Create: `apps/admin/src/fields/{RelationInput.tsx,EntryPicker.tsx}`
- Test: `apps/admin/test/relation.test.tsx`

**Interfaces:**
- Consumes: `findEntries` (Task 8), `titleField` and `EntryTitle` (Task 9).
- Produces: registers `relation`. One: the value is `{ id } | null`. Many: the value is `{ id }[]`, in order. `<EntryPicker collection multiple onPick />` searches drafts by title, 20 at a time.

- [ ] **Step 1: Write the failing tests:**
  - Picking an author sets `{ id }` and shows their title.
  - A many-relation adds several, reorders with Move up and Move down, and removes.
  - A linked id that no longer exists shows "Missing entry" with Remove.
  - The picker is a dialog with focus in its search box, and Esc closes it and returns focus.
- [ ] **Step 2: Run them:** `pnpm vitest run --project admin`. Expect FAIL.
- [ ] **Step 3: Implement** with shadcn `dialog` and `command`. Load linked titles with one `findEntries(to, { stage: "draft", where: { id: { in: ids } } })`.
- [ ] **Step 4: Run them:** `pnpm vitest run --project admin`. Expect PASS.
- [ ] **Step 5: Commit:** `feat(admin): add relation inputs`

### Task 14: Autosave state machine

**Files:**
- Create: `apps/admin/src/editor/autosave.ts`
- Test: `apps/admin/test/autosave.test.ts`

**Interfaces:**
- Produces: `createAutosave(options): Autosave`, a framework-free object driven by fake timers in tests.
  - `options` is `{ save(changes: Record<string, unknown>, version: number): Promise<{ version: number; entry: Entry }>; create?(values): Promise<{ id: string; version: number; entry: Entry }>; delayMs?: number /* 800 */; retryDelaysMs?: number[] /* [2000, 4000, 8000] */; isFollowingSlug(name: string): boolean; knownFields(): ReadonlySet<string> }`.
  - `Autosave` has `change(name, value)`, `flush(): Promise<void>`, `retry()`, `overwrite()` and `subscribe(listener)`.
  - Its `state` is `{ kind: "saved" | "pending" | "saving" | "failed" | "stale" | "loggedOut"; version: number; error?: ApiFailure; staleBy?: UpdatedBy | null; dropped?: string[] }`.
  - Behaviour:
    - Changes are merged into a pending set. A save starts `delayMs` after the last change, with only one in flight. Changes during a save stay pending for the next one.
    - The first save of a new entry calls `create`.
    - `stale` stops saving and keeps the pending set. `overwrite()` sends the pending set, plus every field changed since the last successful save, based on the `version` in the failure's `extra`.
    - A `conflict` on a following slug retries with `-2`, then `-3`, up to `-20`.
    - `invalid` issues naming unknown fields drop those fields and record them in `dropped`.
    - `unauthorized` gives `loggedOut` and keeps everything. `retry()` resumes.
    - Network errors give `failed` and retry after each delay, then wait.

- [ ] **Step 1: Write the failing tests** (`vi.useFakeTimers()`)

```ts
it("saves once, 800 ms after the last change", async () => {
  a.change("title", "A"); await vi.advanceTimersByTimeAsync(500); a.change("title", "AB")
  await vi.advanceTimersByTimeAsync(799); expect(save).not.toHaveBeenCalled()
  await vi.advanceTimersByTimeAsync(1); expect(save).toHaveBeenCalledWith({ title: "AB" }, 1)
})
it("keeps changes made during a save for the next one", async () => { /* second save gets only the new field, with the new version */ })
it("stops on stale and overwrites with every field changed since the last save", async () => { /* state.kind "stale", staleBy set; overwrite() sends them with extra.version */ })
it("retries a taken following slug with -2 up to -20", async () => { /* conflict on slug 19 times, then the error is shown */ })
it("never changes a slug the person typed", async () => { /* isFollowingSlug false: conflict goes straight to failed */ })
it("drops fields the schema no longer has and says which", async () => { /* Review Focus 1 */ })
it("keeps everything when logged out and resumes after retry", async () => { /* Review Focus 2 */ })
it("retries network failures after 2, 4 and 8 seconds, then waits for Retry", async () => { /* Review Focus 3 */ })
it("flush sends pending changes at once", async () => { /* no timer needed */ })
```

- [ ] **Step 2: Run them:** `pnpm vitest run apps/admin/test/autosave.test.ts`. Expect FAIL.
- [ ] **Step 3: Implement `createAutosave`** in `autosave.ts`.
- [ ] **Step 4: Run them:** `pnpm vitest run apps/admin/test/autosave.test.ts`. Expect PASS.
- [ ] **Step 5: Commit:** `feat(admin): add autosave`

### Task 15: Entry editor screen

**Files:**
- Create: `apps/admin/src/editor/useEntryEditor.ts`, `apps/admin/src/routes/editor.tsx`, `apps/admin/src/editor/{DetailsPanel.tsx,ConflictBanner.tsx,SaveState.tsx,IssueSummary.tsx}`
- Test: `apps/admin/test/editor.test.tsx`

**Interfaces:**
- Consumes: `createAutosave` (Task 14), the field registry (Tasks 11 to 13), the API calls (Task 8), `statusOf` (Task 9), `getAuth()` for the current user's name.
- Produces: routes `/admin/c/$collection/new`, `/admin/c/$collection/$id` and `/admin/s/$singleton`. `useEntryEditor(target | { kind: "new"; collection })` returns `{ entry, values, state, change, publish, unpublish, remove, reload, overwrite }`.

- [ ] **Step 1: Write the failing tests** (mocked `api`, fake timers)
  - New entry: nothing is sent until the first change. Then `POST`, and the address becomes the new id with `replace`.
  - The save state reads "Saving…", "Saved" or "Not saved". "Not saved" has a Retry key.
  - Publish flushes pending changes, then publishes with the saved version. The panel then reads "Published". With an already published entry, the button reads "Publish changes".
  - Required fields left empty: the server's issues show next to each field. The summary "2 fields need a value before publishing" focuses the first one when clicked.
  - Conflict banner copy:
    - "Aisyah saved this entry while you were editing. Reload to see their version, or overwrite it with yours."
    - For a token: "The token Website build saved this entry…"
    - For `null`: "Someone saved this entry…"
    - For the current user: "You saved this entry in another tab. Reload to see that version, or overwrite it with this one." (Review Focus 4)
  - Reload asks "Discard your unsaved changes?" first. Overwrite calls `overwrite()`.
  - A publish answered with `stale` shows the same banner.
  - Delete asks "Delete Home? This can't be undone." and returns to the list.
  - The singleton editor has no Delete. Its first save sends version 0.
  - Leaving with pending changes flushes them. `beforeunload` prompts only if the flush failed.
  - A `loggedOut` state shows a dialog, "Your session ended. Log in again to keep editing; your changes are kept.", with a login form in place.
- [ ] **Step 2: Run them:** `pnpm vitest run --project admin`. Expect FAIL.
- [ ] **Step 3: Implement** the layout from the mockup: top bar (breadcrumb, status, save state, publish), form, and details panel (status sentence, Publish or Publish changes, Unpublish, Created, Published, Last saved, Version, Delete entry). The status sentence for Changed is "Visitors see the version from {published date}. Your changes stay in the draft until you publish." Fields render in schema order through `fieldInput`.
- [ ] **Step 4: Run them:** `pnpm vitest run --project admin`. Expect PASS.
- [ ] **Step 5: Commit:** `feat(admin): edit, publish and delete entries`

### Task 16: Block editor

**Files:**
- Create: `apps/admin/src/blocks/{BlocksInput.tsx,BlockCard.tsx,AddBlockMenu.tsx,blocks.ts}`
- Test: `apps/admin/test/blocks.test.tsx`, `apps/admin/test/blocks-model.test.ts`

**Interfaces:**
- Consumes: the field registry (Task 11), `EntityIcon` and `labelOf` (Task 9), `Key` (Task 7).
- Produces: registers `blocks`. The value is `BlockItem[]`, with `BlockItem = { id: string; type: string } & Record<string, unknown>`. `blocks.ts` holds pure helpers, each returning a new array: `addBlock(items, type, at?)`, `moveBlock(items, from, to)`, `duplicateBlock(items, index)` (with a new id) and `removeBlock(items, index)`. It also has `summaryOf(block: BlockDef, item): string | null`, giving the first non-empty text field.

- [ ] **Step 1: Write the failing tests:**
  - The helpers keep ids, give duplicates a new id, and `moveBlock` handles both directions.
  - Add block lists only the field's `allow` types, searchable. A new block is added at the end and opens with focus on its first field. "Add block below" from a card's menu inserts after it.
  - Folded cards show `summaryOf`.
  - Keyboard reordering: focus a handle, press Space, ArrowDown, Space, and the order changes. The live region announces "Moved Rich text to position 2 of 4". Esc during a move restores the order.
  - Move up and Move down in the menu work, and are disabled at the ends.
  - Remove takes effect at once and shows "Removed Hero" with Undo for 8 seconds. Undo restores the block at its place with the same id.
  - An item whose `type` isn't in the schema's blocks shows "This block type no longer exists", its values as read-only JSON, and only Remove.
  - Nested fields use the registry and send changes up as a new array.
- [ ] **Step 2: Run them:** `pnpm vitest run --project admin`. Expect FAIL.
- [ ] **Step 3: Implement** with `@dnd-kit/core` and `@dnd-kit/sortable`, using `KeyboardSensor` with `sortableKeyboardCoordinates` and custom announcements. Lay the cards out as in the mockup.
- [ ] **Step 4: Run them:** `pnpm vitest run --project admin`. Expect PASS.
- [ ] **Step 5: Commit:** `feat(admin): add the block editor`

### Task 17: End-to-end, accessibility, CI and docs

**Files:**
- Create: `apps/admin/e2e/{playwright.config.ts,global-setup.ts,powcket.schema.ts,editing.spec.ts,keyboard.spec.ts,conflict.spec.ts,a11y.spec.ts}`
- Modify: `apps/admin/package.json` (`e2e` script), `.github/workflows/ci.yml` (an `e2e` job), `docs/measurements.md`, `README.md`

**Interfaces:**
- Consumes: everything above.
- Produces:
  - `global-setup.ts` builds the admin, then starts `node packages/server/src/bin.ts dev --schema apps/admin/e2e/powcket.schema.ts --database <temp dir>/data.db --port 4455`. It reads the join link from stdout, stores it in `process.env.POWCKET_JOIN_URL`, and stops the server in teardown.
  - The test schema has `news` (`title` required, `slug` from title, `category` select, `body` richtext), `pages` (`title`, `body` blocks allowing `hero`, `richText`, `latestNews`), `authors`, and `settings` as a singleton.

- [ ] **Step 1: Write the end-to-end tests:**
  - `editing.spec.ts`: join with the link, create a News entry, publish it, and see it as Published in the list.
  - `keyboard.spec.ts`: with only the keyboard, create a News entry and publish it. Build a page with three blocks and move the last to the top. The order is confirmed by reading the entry through the API with an API token made with `powcket token`.
  - `conflict.spec.ts`: two browser contexts, logged in as two people, edit one entry. The second sees "… saved this entry while you were editing", chooses Overwrite, and the saved title is theirs.
  - `a11y.spec.ts`: axe finds no violations on login, list and editor in light and dark. Each screen is saved as a screenshot under `apps/admin/e2e/screenshots/`. These are reference images, not compared.
- [ ] **Step 2: Run them:** `pnpm --filter admin e2e`. Expect PASS. Fix the app, not the tests, when a test finds a real problem.
- [ ] **Step 3: Add the CI job:** ubuntu, `pnpm install`, `pnpm exec playwright install --with-deps chromium`, `pnpm --filter admin e2e`. Upload the screenshots as an artifact.
- [ ] **Step 4: Record measurements.** Add a "2026-12-13, milestone 4" section to `docs/measurements.md` with the built admin's total size, and the gzipped size of its JavaScript and CSS. Also record the server's start time and idle memory, measured the same way as before, to show the admin adds nothing until it's opened.
- [ ] **Step 5: Document.** Add an "Editing content" section to `README.md`: open `/admin`, join with the link from the terminal, what the statuses mean, autosave and conflict warnings, and that media, the content type builder and preview come later. Add one line for `pnpm --filter admin dev` to the contributing notes.
- [ ] **Step 6: Run everything:** `pnpm build && pnpm check && pnpm --filter admin e2e`. Expect PASS.
- [ ] **Step 7: Commit:** `test(admin): add end-to-end and accessibility checks`, then `docs: describe the admin`
