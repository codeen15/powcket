# Content Releases Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Editors group entry changes under a named release and publish them all at once, now or at a scheduled time, all or nothing.

**Architecture:** The store gains a batch transaction that checks every entry first and then writes them, plus a hook that takes an entry out of its release whenever it is published, unpublished or deleted on its own. A `Releases` service, made per schema like the store, keeps releases and their items in two system tables and publishes through that batch. A scheduler, one per server like the webhook sender, claims due releases in the database so that only one copy publishes each. The admin gets a Releases page, a release page, an editor banner and picker, and a bulk action.

**Tech Stack:** As milestone 8. No new dependencies.

**Spec:** `docs/superpowers/specs/2026-12-14-content-releases-design.md`, on top of the v1 design and milestones 4 to 7.

## Global Constraints

- All constraints from the earlier plans still apply: Node `>=24`, no native dependencies, `.ts` sources under type stripping, the MIT packages never import the AGPL ones, the admin never imports the server, design tokens only, WCAG AA in both themes, full keyboard use, reduced motion, status never by colour alone.
- "Release" here always means a group of content changes. The user-facing doc is `docs/content-releases.md`, never anything near `docs/releasing.md`.
- Each entry is in at most one release that isn't published. Release names: trimmed, 1 to 80 characters, unique among releases that aren't published.
- Statuses: `open`, `scheduled`, `publishing`, `published`, `failed`. Item actions: `publish`, `unpublish`.
- A release publishes each entry's **latest draft**, without the version check (decision A).
- Publishing a release is one transaction. If anything fails, nothing goes live and the release becomes `failed` with its problems.
- Scheduled releases go out within about a minute of their time. The scheduler checks every 15 seconds, and a claim lasts 60 seconds. "Late" means more than 5 minutes after `publishAt`.
- Publishing, unpublishing or deleting an entry by any route takes it out of its release in the same transaction. API answers keep their shape.
- Reading releases needs `drafts`, so preview keys can't. Changing them needs `write`. Every new route goes in the table in `packages/server/test/permissions.test.ts`.
- Server tests that touch the database run through `describeEachDb`.
- Times are stored and sent as UTC ISO strings. The admin shows them in the browser's time zone, with the zone's name.

## Decisions this plan adds to the spec

- **Entry lookup route:** `GET /api/releases/entries/:type` answers `ReleaseRef[]` for every entry of that type that is in an unpublished release. It replaces the spec's `GET /api/releases/entry/:type/:entryId`, because the editor and the bulk confirmation both need it, and singletons have no entry id in the API.
- **Removing an item:** `DELETE /api/releases/:id/items/:type/:entryId?`. The id is left out for a singleton. Adding uses `{ type, id?, action }` the same way.
- **`POST /api/releases/:id/publish` always answers `{ data: Release }`.** Its `status` is `published` or `failed`. It doesn't answer with an error when items fail, so the admin and the scheduler handle both outcomes in one shape. It answers `conflict` only when the release is already published or being published.
- **An unpublish item can only be added for an entry that is live** (`invalid` otherwise). A publish item can be added for any entry.
- **A failed release** keeps `failed` until it is published or scheduled again. It can be edited, deleted, published now or scheduled. Unschedule is only for `scheduled`.
- **An entry deleted on its own leaves its release** through the hook. "Deleted before publishing" therefore only happens to items whose type was removed from the schema, or whose entry was deleted by a schema change.
- **Problems** are stored as `ReleaseProblem[]` JSON: `{ type: string; entryId: string | null; title: string | null; message: string; path?: string }`.

## Review Focus

1. **Two entries in one release swap their slugs** (A takes B's slug and B takes A's): the release publishes, with no unique clash. Tested in Task 1.
2. **No server is running at the scheduled time:** the next server to start publishes the release once, and marks it late. Tested in Task 4.
3. **A field becomes required by a live schema edit after an entry was added:** the release fails, naming that entry and field, and nothing goes live. Renaming the collection keeps its items. Tested in Tasks 2 and 3.
4. **An editor's autosave lands while the release is publishing, or just after:** the editor's next save, with the version it had, isn't refused as stale. The entry then shows as Changed. Tested in Task 3.
5. **Scheduling across a daylight-saving change, or from a browser in another zone than the server:** the release goes out at the moment the person picked. Tested in Task 6.

## File Structure

```
packages/server/src/content/store.ts        batch(), and the leaveRelease hook
packages/server/src/releases/
  tables.ts      _releases and _release_items
  releases.ts    the service: list, get, create, rename, delete, items, entries, publish, schedule
  scheduler.ts   finds and claims due releases
packages/server/src/api/releases.ts
packages/server/src/{server.ts, api/app.ts, auth/tables.ts}
packages/server/test/{store,releases,release-scheduler,releases-api,permissions}.test.ts
apps/admin/src/api/releases.ts
apps/admin/src/releases/{ReleaseList,ReleasePage,ScheduleDialog,ReleasePicker,ReleaseBanner}.tsx, time.ts
apps/admin/src/routes/releases.tsx
apps/admin/src/{router.ts, components/Shell.tsx, routes/editor.tsx, editor/DetailsPanel.tsx, list/BulkBar.tsx}
apps/admin/test/{releases,release-time,editor-release,bulk-release}.test.tsx
apps/admin/e2e/releases.spec.ts
docs/content-releases.md, docs/README.md, docs/editing.md, CHANGELOG.md
```

---

### Task 1: The store's batch and the leave hook

**Files:**
- Modify: `packages/server/src/content/store.ts`
- Test: `packages/server/test/store.test.ts`

**Interfaces:**
- Produces:
```ts
export type BatchItem = { entity: ParsedEntity; id: string; action: "publish" | "unpublish" }
export type BatchCheck =
  | { gone: true }                               // no draft row
  | { gone: false; issues: Issue[]; version: number; live: boolean; unchanged: boolean }
  // unchanged: publish with published version === draft version, or unpublish of an entry that isn't live
export interface Batch {
  check(item: BatchItem): Promise<BatchCheck>
  /** Removes the published rows of every item first, then writes. Skips unchanged items. Records events.
   *  Never calls leaveRelease: the release itself is what publishes them. */
  apply(items: BatchItem[], by: Actor | null): Promise<void>
}
// Store gains:
/** Runs `work` in one transaction. A unique clash anywhere fails it with `conflict`, naming the field. */
batch<T>(work: (batch: Batch, trx: Kysely<any>) => Promise<T>): Promise<T>
// createStore options gain:
/** Called in the transaction of every publish, unpublish and delete of one entry. */
leaveRelease?: (trx: Kysely<any>, entity: ParsedEntity, id: string) => Promise<void>
```
- `publish` and `unpublish` keep their behaviour, built from the same internal steps that `apply` uses.

- [ ] **Step 1: Write the failing tests** in `describeEachDb("store", …)`:
  - `"a batch publishes and unpublishes together, with one event each"`: publish two `posts` drafts and unpublish a live one in one `batch`. All three stages are as expected, and three events are recorded.
  - `"a batch writes nothing when any write fails"`: a second item whose slug clashes with a live entry outside the batch makes `batch` throw `conflict` with `issues[0].path === "slug"`, and the first item stays unpublished.
  - `"entries in a batch can swap slugs"` (Review Focus 1): A is live as `a` and B as `b`. Their drafts are changed to `b` and `a`. One `apply` publishes both.
  - `"check reports what would stop publishing, and changes nothing"`: a `posts` draft without `title` gives an issue at `"title"`. A missing id gives `{ gone: true }`. A live, unchanged draft gives `unchanged: true`.
  - `"apply skips unchanged items and records nothing for them"`.
  - `"publishing, unpublishing or deleting one entry calls leaveRelease in its transaction"`: a hook that throws makes `publish` fail and leaves nothing published.
- [ ] **Step 2: Run them to see them fail.** Run `pnpm vitest run packages/server/test/store.test.ts`. Expected: FAIL, `batch is not a function`.
- [ ] **Step 3: Implement `batch`, `Batch.check`, `Batch.apply` and the `leaveRelease` option in `store.ts`.** Factor today's `publish` and `unpublish` bodies into internal `publishRow` and `unpublishRow` (without `removePublished`) so that `apply` can call `removePublished` for all items first. `batch` uses the existing `write` so that unique clashes turn into `conflict`. `check` uses `load` without throwing (`gone`) and `missingRequired`.
- [ ] **Step 4: Run the store tests until they pass.** Run `pnpm vitest run packages/server/test/store.test.ts`. Expected: PASS on sqlite and pglite.
- [ ] **Step 5: Commit** `feat(server): publish many entries in one transaction, and tell releases when one is published alone`.

### Task 2: Release tables and the service, without publishing

**Files:**
- Create: `packages/server/src/releases/tables.ts`, `packages/server/src/releases/releases.ts`
- Modify: `packages/server/src/auth/tables.ts` (`createAuthTables` calls `createReleaseTables` in its transaction)
- Test: `packages/server/test/releases.test.ts`

**Interfaces:**
- Consumes: `Store.batch`, `BatchCheck` from Task 1.
- Produces:
```ts
export const RELEASES = "_releases"; export const RELEASE_ITEMS = "_release_items"
export type ReleaseStatus = "open" | "scheduled" | "publishing" | "published" | "failed"
export type ReleaseAction = "publish" | "unpublish"
export type ReleaseNote = "changed" | "needs_value" | "nothing_to_publish" | "gone"
export type ReleaseItem = {
  type: string | null          // null when the type is gone from the schema
  entryId: string | null       // null for a singleton
  title: string | null
  action: ReleaseAction
  addedAt: string; addedBy: UpdatedBy | null   // UpdatedBy from @powcket/schema
  notes: ReleaseNote[]; issues: Issue[]
  publishedVersion: number | null  // set on published releases
}
export type ReleaseSummary = {
  id: string; name: string; status: ReleaseStatus; items: number
  publishAt: string | null; publishedAt: string | null; late: boolean
  scheduledBy: UpdatedBy | null; publishedBy: UpdatedBy | null
  createdAt: string; problems: ReleaseProblem[]
}
export type Release = ReleaseSummary & { list: ReleaseItem[] }
export type ReleaseRef = { entryId: string | null; action: ReleaseAction; release: { id: string; name: string; status: ReleaseStatus; publishAt: string | null } }
export interface Releases {
  list(): Promise<ReleaseSummary[]>      // unpublished by publishAt (nulls last) then name; then published, newest first
  get(id: string): Promise<Release>
  create(input: unknown, by: Actor): Promise<Release>
  rename(id: string, input: unknown): Promise<Release>
  remove(id: string): Promise<void>
  /** Adds an entry, or moves it from the release it is in. */
  addItem(id: string, input: unknown, by: Actor): Promise<Release>
  removeItem(id: string, type: string, entryId?: string): Promise<Release>
  entries(type: string): Promise<ReleaseRef[]>
  /** For createStore's leaveRelease. */
  leave(trx: Kysely<any>, entity: ParsedEntity, id: string): Promise<void>
}
export function createReleases(db: Db, schema: ParsedSchema, store: Store): Releases
```
- Tables. `_releases`: `id`, `name`, `status`, `active` (1 or null), `publishAt`, `scheduledBy`, `publishedAt`, `publishedBy`, `problems` (JSON text), `claimId`, `claimedUntil`, `createdAt`, `createdBy`, with a unique index on `(name, active)`. `_release_items`: `releaseId`, `entityId`, `entryId`, `action`, `addedVersion`, `publishedVersion`, `addedAt`, `addedBy`, `active`, with the primary key `(releaseId, entityId, entryId)` and a unique index on `(entityId, entryId, active)`. Index `_releases(status, publishAt)`.
- `active` is `1` until the release is published, then null on the release and its items.
- Items store `entityId` (the schema id) and the internal entry id (`SINGLETON_ID` for singletons). The service turns them into `type` names and null entry ids at its edges.

- [ ] **Step 1: Write the failing tests** in `describeEachDb("releases", …)`, with the `blog` fixtures, auth tables and a user:
  - `"creates, renames and lists releases"`: a name is trimmed. `""`, 81 characters and a duplicate of an unpublished release's name are `invalid` at `"name"`.
  - `"an entry is in one release at a time, and adding it again moves it"`: add `posts/A` to R1, then to R2. R1 has no items. `entries("posts")` gives one ref to R2.
  - `"two adds at once can't put one entry in two releases"`: add the same entry to R1 and R2 with `Promise.all`. Exactly one release has it afterwards, and the other call either moved it or failed with `conflict`.
  - `"singletons go in releases too"`: `addItem(R, { type: "siteSettings", action: "publish" })` gives an item with `entryId: null`.
  - `"unpublish needs a live entry"`: `invalid` at `"action"` for a draft-only entry.
  - `"notes say what publishing would do"`: a draft saved after adding gets `changed`. A `posts` draft without a title gets `needs_value`, with an issue at `"title"`. A live, unchanged entry gets `nothing_to_publish`.
  - `"renaming a collection keeps its items"` (Review Focus 3): build a second service on a schema where `posts` (id `c_posts`) is renamed `articles`. `get` shows the item with `type: "articles"`.
  - `"an item whose type is gone is noted as gone"`: a schema without `c_pages` gives `type: null, notes: ["gone"]`.
  - `"leave takes an entry out of its release"`: `store.publish` on an entry in R (the store made with `leaveRelease: releases.leave`) leaves R empty.
  - `"a release can't be changed once published"`: set the status to `published` directly in the table. `rename`, `addItem`, `removeItem` and `remove` are `conflict`. On a `scheduled` release, `addItem` works.
- [ ] **Step 2: Run them to see them fail.** Run `pnpm vitest run packages/server/test/releases.test.ts`. Expected: FAIL, module not found.
- [ ] **Step 3: Implement `tables.ts` and `releases.ts` as above.** Names of people go through `namesOf` from `content/actors.ts`, as `updatedBy` does. Notes come from `Batch.check`, inside `store.batch` with a transaction that writes nothing.
- [ ] **Step 4: Run the release tests until they pass.** Run `pnpm vitest run packages/server/test/releases.test.ts packages/server/test/tables.test.ts`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(server): keep releases and their entries`.

### Task 3: Publishing a release

**Files:**
- Modify: `packages/server/src/releases/releases.ts`
- Test: `packages/server/test/releases.test.ts`

**Interfaces:**
- Produces, on `Releases`:
```ts
/** `claimId` is given by the scheduler, which has already set `publishing`. Without it, the release must not be
 *  published or publishing with a live claim (`conflict` otherwise). Answers with the release as it ends up. */
publish(id: string, by: Actor | null, options?: { claimId?: string; now?: Date }): Promise<Release>
schedule(id: string, input: unknown, by: Actor, now?: Date): Promise<Release>   // { at }: ISO with an offset, after now
unschedule(id: string): Promise<Release>
```

- [ ] **Step 1: Write the failing tests:**
  - `"publishes every item at once, as the latest draft"`: add A, then edit A. Publishing makes A's live title the edited one. The release is `published` with `publishedVersion` on each item, and the entry can join a new release afterwards.
  - `"one item that can't be published fails the whole release"` (Review Focus 3): A is fine and B has no title. Answer: `status: "failed"`, `problems: [{ type: "posts", entryId: B, message: …, path: "title" }]`. A isn't live.
  - `"a unique clash with an entry outside fails the release"`: the problem names `slug`.
  - `"a failed release can be published once the problem is fixed"`.
  - `"items whose type is gone are left out and listed"`.
  - `"an empty release can't be published or scheduled"`: `invalid`.
  - `"publishing doesn't make the editor's next save stale"` (Review Focus 4): read A's draft version, publish the release, then `store.update(A, …, { version })` succeeds. The draft is then newer than the published version.
  - `"a claim that isn't ours publishes nothing"`: set `publishing` with `claimId: "other"`. `publish(id, null, { claimId: "mine" })` leaves it as it was.
  - `"schedule needs a time in the future, with an offset"`: `"2020-01-01T00:00:00Z"`, `"2030-01-01T09:00"` (no offset) and `"soon"` are `invalid` at `"at"`. A valid time is stored as UTC, and `unschedule` goes back to `open`.
- [ ] **Step 2: Run them to see them fail.** Expected: FAIL, `publish is not a function`.
- [ ] **Step 3: Implement.** In one `store.batch`:
  1. Lock the release row (`for update` on Postgres) and check its status and claim.
  2. `check` every item, and collect problems for `gone: false` items with issues.
  3. If there are any, throw a private error, so the transaction rolls back.
  4. Otherwise `apply` the items that aren't gone, and mark the release and its items published (`active` null, `publishedVersion`, `publishedAt`, `publishedBy`, claim cleared).

  If the batch throws the private error or a `conflict`, a second transaction marks the release `failed`, with the problems and the claim cleared. A release published by the scheduler stores `publishedBy` null.
- [ ] **Step 4: Run the release tests until they pass.** Run `pnpm vitest run packages/server/test/releases.test.ts`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(server): publish a release all at once, or not at all`.

### Task 4: The scheduler, and wiring into the server

**Files:**
- Create: `packages/server/src/releases/scheduler.ts`
- Modify: `packages/server/src/server.ts`
- Test: `packages/server/test/release-scheduler.test.ts`

**Interfaces:**
- Consumes: `Releases.publish` with `claimId`, from Task 3.
- Produces:
```ts
export type Scheduler = { wake(): void; stop(): Promise<void> }
export function createScheduler(db: Db, releases: () => Releases, options?: { now?: () => Date; pollMs?: number; claimMs?: number }): Scheduler
// defaults: pollMs 15_000, claimMs 60_000
```
- To claim a due release: `update _releases set status = 'publishing', claimId = <random>, claimedUntil = now + claimMs where id = ? and ((status = 'scheduled' and publishAt <= now) or (status = 'publishing' and claimedUntil < now))`. The release is ours only if one row changed.
- In `server.ts`: `serveSchema` creates the store with `leaveRelease: (…) => releases.leave(…)` and `createReleases(db, schema, store)`, and passes `releases` to `createApp`. One scheduler is started after `listen`, reads the current `releases`, and is stopped in `close` before the database closes. `schedule` and `unschedule` call `scheduler.wake()`, through a callback given to the app.

- [ ] **Step 1: Write the failing tests** in `describeEachDb("release scheduler", …)`, with an injected clock and `pollMs: 20`:
  - `"publishes a release when its time comes"`.
  - `"a time that passed while nothing ran is published at start, and marked late"` (Review Focus 2): `publishAt` 10 minutes before `now`. After the first check: `status: "published"`, `late: true`.
  - `"two schedulers on one database publish it once"`: two schedulers on the same `Db`, one release. Exactly one set of events is recorded.
  - `"takes over a claim that ran out"`: a release left `publishing` with `claimedUntil` in the past is published.
  - `"a failed scheduled release is marked failed, and isn't tried again"`.
  - `"stop waits for a publish that is running"`.
- [ ] **Step 2: Run them to see them fail.** Run `pnpm vitest run packages/server/test/release-scheduler.test.ts`. Expected: FAIL, module not found.
- [ ] **Step 3: Implement `createScheduler` and wire it into `server.ts`.** Follow `webhooks/sender.ts`: an unref'd timer, the next check at `min(pollMs, time until the nearest publishAt)`, and errors logged once until a check succeeds.
- [ ] **Step 4: Run the whole server suite until it passes.** Run `pnpm vitest run packages/server`. Expected: PASS, including `follow.test.ts` and `dev.test.ts`.
- [ ] **Step 5: Commit** `feat(server): publish scheduled releases on one copy of the server`.

### Task 5: API routes

**Files:**
- Create: `packages/server/src/api/releases.ts`
- Modify: `packages/server/src/api/app.ts` (`AppOptions.releases: Releases`, `AppOptions.onScheduleChange?: () => void`)
- Test: `packages/server/test/releases-api.test.ts`, `packages/server/test/permissions.test.ts`

**Interfaces:**
- Consumes: `Releases` from Tasks 2 and 3.
- Produces, with `addReleaseRoutes(route: AddRoute, releases: Releases, onScheduleChange: () => void): void`:

| Route | Permission | Answer |
|---|---|---|
| `GET /api/releases` | `drafts` | `ReleaseSummary[]` |
| `POST /api/releases` | `write` | `Release`, 201 |
| `GET /api/releases/entries/:type` | `drafts` | `ReleaseRef[]` |
| `GET /api/releases/:id` | `drafts` | `Release` |
| `PATCH /api/releases/:id` | `write` | `Release` |
| `DELETE /api/releases/:id` | `write` | `null` |
| `PUT /api/releases/:id/items` | `write` | `Release` |
| `DELETE /api/releases/:id/items/:type/:entryId?` | `write` | `Release` |
| `POST /api/releases/:id/publish` | `write` | `Release` |
| `POST /api/releases/:id/schedule` | `write` | `Release` |
| `POST /api/releases/:id/unschedule` | `write` | `Release` |

  Register `entries/:type` before `:id`.

- [ ] **Step 1: Add the 11 rows to the permissions table, and write the failing API tests:**
  - `"an editor makes a release, adds an entry, and publishes it"`: the entry is live, and `GET /api/content/posts/:id` shows the new title.
  - `"publishing an entry in a release by API takes it out, and the answer doesn't change"`: the answer equals what it was before releases, and `GET /api/releases/entries/posts` is `[]`.
  - `"a preview key can't read releases"`: `forbidden`.
  - `"a read token can't, a drafts token can read, a write token can change"`.
- [ ] **Step 2: Run them to see them fail.** Run `pnpm vitest run packages/server/test/releases-api.test.ts packages/server/test/permissions.test.ts`. Expected: FAIL with 404s.
- [ ] **Step 3: Implement `addReleaseRoutes`, and register it in `createApp`.** Use `bodyOf`, `idOf` and `actorOf` from `access.ts`.
- [ ] **Step 4: Run the tests until they pass.** Expected: PASS.
- [ ] **Step 5: Commit** `feat(server): routes for releases`.

### Task 6: Admin, the Releases pages

**Files:**
- Create: `apps/admin/src/api/releases.ts`, `apps/admin/src/routes/releases.tsx`, `apps/admin/src/releases/{ReleaseList,ReleasePage,ScheduleDialog}.tsx`, `apps/admin/src/releases/time.ts`
- Modify: `apps/admin/src/router.ts`, `apps/admin/src/components/Shell.tsx`
- Test: `apps/admin/test/releases.test.tsx`, `apps/admin/test/release-time.test.ts`

**Interfaces:**
- Consumes: the routes and types of Task 5, mirrored in `api/releases.ts` with a comment naming `packages/server/src/releases/releases.ts`, as `api/settings.ts` does.
- Produces:
```ts
// api/releases.ts
export const releasesQuery: QueryOptions<ReleaseSummary[]>   // key ["releases"]
export const releaseQuery: (id: string) => QueryOptions<Release>
export const releaseRefsQuery: (type: string) => QueryOptions<ReleaseRef[]>   // key ["releases", "entries", type]
export function createRelease(name: string): Promise<Release>
export function addToRelease(id: string, item: { type: string; id?: string; action: ReleaseAction }): Promise<Release>
export function removeFromRelease(id: string, type: string, entryId?: string): Promise<Release>
export function publishRelease(id: string): Promise<Release>
export function scheduleRelease(id: string, at: string): Promise<Release>
export function unscheduleRelease(id: string): Promise<Release>
export function renameRelease(id: string, name: string): Promise<Release>
export function deleteRelease(id: string): Promise<void>
// releases/time.ts
/** "2026-03-16T09:00" in the browser's zone → an ISO string with that moment's offset. */
export function localToIso(local: string): string
/** For display: "Mon 16 Mar, 09:00 (GMT+8)". */
export function formatScheduled(iso: string): string
```
- Routes `/releases` and `/releases/$id`. The sidebar item **Releases** goes after Content types, with a count badge of failed releases (text plus an accessible label, never colour alone).
- Use the layout, copy and rows of the spec's "Releases page" and "A release". Use `PageBar` for the top bar, `Confirm` for Publish now ("Publish 12 changes now? Visitors see them at once.") and for Delete release.

- [ ] **Step 1: Write the failing tests:**
  - `release-time.test.ts` (Review Focus 5): with `TZ=Europe/London`, `localToIso("2026-03-29T09:00")` is `"2026-03-29T09:00:00+01:00"` and `localToIso("2026-03-28T09:00")` is `"2026-03-28T09:00:00+00:00"`. `formatScheduled` names the zone. Set `TZ` per test, as `dates.test.ts` does.
  - `releases.test.tsx`, with the fake fetch from `test/fetch.ts`:
    - `"lists unpublished releases first, and shows a failed count in the sidebar"`.
    - `"a release lists its entries with their notes"`: shows "Changed since added", "Price needs a value" and "Nothing to publish".
    - `"Publish now confirms, then shows the release as published"`.
    - `"a failed publish shows each problem with a link to the entry"`.
    - `"Schedule refuses a time in the past, and shows the zone"`.
    - `"a published release is read only"`: no Remove, Publish or Schedule.
- [ ] **Step 2: Run them to see them fail.** Run `pnpm vitest run apps/admin/test/releases.test.tsx apps/admin/test/release-time.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement the API module, the time helpers, the pages, the dialog, the route and the sidebar item.**
- [ ] **Step 4: Run the admin suite and the typecheck until they pass.** Run `pnpm vitest run apps/admin && pnpm typecheck`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(admin): the Releases page and a release`.

### Task 7: Admin, releases in the editor

**Files:**
- Create: `apps/admin/src/releases/{ReleasePicker,ReleaseBanner}.tsx`
- Modify: `apps/admin/src/routes/editor.tsx`, `apps/admin/src/editor/DetailsPanel.tsx`
- Test: `apps/admin/test/editor-release.test.tsx`

**Interfaces:**
- Consumes: `releaseRefsQuery`, `addToRelease`, `removeFromRelease`, `createRelease` and `formatScheduled` from Task 6.
- Produces: `ReleasePicker({ live, onPick(release: { id } | { name }, action): void })`. It lists open, scheduled and failed releases, has "New release…", and offers Unpublish only when `live`. It's reused by Task 8.
- Copy, from the spec:
  - Banner: "In {name}, scheduled for {formatScheduled}. Your edits go live with it." Without a schedule: "In {name}. Your edits go live when it's published." Unpublish rows: "{name} will unpublish this entry on {time}." Actions: **Open release**, **Remove from release**.
  - Publish label: "Publish now, outside {name}". Confirmation: "Publish this entry now? It leaves {name}, and visitors see it at once."
  - Unpublish in a release: "Unpublish this entry now? It leaves {name}."
  - Delete in a release adds to its confirmation: "It also leaves {name}."
- After a publish, an unpublish or a delete, invalidate `["releases"]`.

- [ ] **Step 1: Write the failing tests:**
  - `"an entry in a scheduled release shows the banner with its time"`.
  - `"Add to release puts the entry in the chosen release, and the banner appears"`.
  - `"Unpublish is only offered for a live entry"`.
  - `"Publish in a release asks first, and says which release it leaves"`.
  - `"Remove from release takes the banner away"`.
  - `"a singleton in a release shows the banner too"`.
- [ ] **Step 2: Run them to see them fail.** Run `pnpm vitest run apps/admin/test/editor-release.test.tsx`. Expected: FAIL.
- [ ] **Step 3: Implement the picker, the banner and the editor changes.** The picker sits next to Publish in the top bar and in `DetailsPanel`.
- [ ] **Step 4: Run the admin suite until it passes.** Run `pnpm vitest run apps/admin`. Expected: PASS, including the existing `editor.test.tsx` and `save.test.tsx`.
- [ ] **Step 5: Commit** `feat(admin): add entries to releases from the editor`.

### Task 8: Admin, bulk "Add to release…"

**Files:**
- Modify: `apps/admin/src/list/BulkBar.tsx`
- Test: `apps/admin/test/bulk-release.test.tsx`

**Interfaces:**
- Consumes: `ReleasePicker`, `releaseRefsQuery` and `addToRelease` from Tasks 6 and 7.
- The confirmation lists the selected entries that are in another release: "Spring opening is in Footer rewrite, and moves to Spring launch." Adds run one after another, like the other bulk actions, and failures are reported per entry. Bulk Publish, Unpublish and Delete name the entries that would leave a release in their existing confirmation.

- [ ] **Step 1: Write the failing tests:**
  - `"adds the selected entries to a release"`.
  - `"says which entries move from another release"`.
  - `"bulk publish names the entries that leave a release"`.
- [ ] **Step 2: Run them to see them fail.** Run `pnpm vitest run apps/admin/test/bulk-release.test.tsx`. Expected: FAIL.
- [ ] **Step 3: Implement the bulk action.**
- [ ] **Step 4: Run the admin suite until it passes.** Run `pnpm vitest run apps/admin`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(admin): add many entries to a release from a list`.

### Task 9: End to end, screenshots and docs

**Files:**
- Create: `apps/admin/e2e/releases.spec.ts`, `docs/content-releases.md`, screenshots `apps/admin/e2e/screenshots/releases-{light,dark}.png` and `release-{light,dark}.png`
- Modify: `docs/README.md`, `docs/editing.md` (a short "Publishing many entries together" pointing to the new page), `CHANGELOG.md` (Unreleased: Added)

- [ ] **Step 1: Write `releases.spec.ts`:**
  - Make a release from the editor, edit the entry, and see "Changed since added" on the release.
  - Publish now, and see the entry live through `GET /api/content`.
  - Schedule a release one minute ahead, and see it published (with a timeout of 90 s).
  - Make an entry fail its required check, publish, and see the Failed state with the sidebar count.
  - Take screenshots in both themes, in the style of the existing specs.
- [ ] **Step 2: Write `docs/content-releases.md`:**
  - What a release is, and that the latest draft goes out.
  - Making one, and adding entries from the editor and from a list.
  - Publishing now and scheduling (time zones, and that a missed time goes out when a server starts, marked late).
  - What happens on failure.
  - That publishing an entry on its own takes it out.
  - The API routes, with the screenshots.
- [ ] **Step 3: Run everything once before pushing** (per the project's habit of batching e2e). Run `pnpm check && pnpm build && pnpm --filter admin e2e`. Expected: all pass, and `docs-links.test.ts` passes with the new page.
- [ ] **Step 4: Commit** `docs: content releases, with end-to-end tests and screenshots`.
