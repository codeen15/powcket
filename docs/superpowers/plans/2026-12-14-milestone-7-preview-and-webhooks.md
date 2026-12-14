# Milestone 7: Live Preview and Webhooks Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** People see their real website with unpublished drafts next to the editor, and websites are told when published content changes.

**Architecture:** A preview key is a signed, stateless token that only reads content. The server puts an entry's address together from `previewUrl`, the website address in Settings and the saved draft. The admin shows it in a frame and tells the page when to refresh. Webhook events are written in the same transaction as the change, in a table that a background sender in `startServer` empties, batching, signing and retrying.

**Tech Stack:** As milestone 6. No new dependencies: `node:crypto` signs on the server, Web Crypto checks in the SDK, global `fetch` sends.

**Spec:** `docs/superpowers/specs/2026-12-14-milestone-7-preview-and-webhooks-design.md`, on top of the v1 design and milestones 4 to 6.

## Global Constraints

- All constraints from the earlier plans still apply: Node `>=24`, no native dependencies, `.ts` sources under type stripping, the MIT packages never import the AGPL ones, the admin never imports the server, design tokens only, WCAG AA in both themes, full keyboard use, reduced motion, status never by colour alone.
- A preview key works for 1 hour, only reads content (published and drafts), and stops working when its maker's account is removed.
- Query parameter: `powcket-preview`. Preview addresses are only made for people who are logged in, never for tokens.
- Website address and complete `previewUrl`s: `https://`, or `http://` for localhost, 127.0.0.1 and [::1].
- Events: `entry.published`, `entry.updated`, `entry.unpublished`, `entry.deleted`, `file.updated`, `file.deleted`, `test`. Draft edits send nothing.
- An event is written in the transaction of its change. Publishing never waits for a website.
- Sending: 2 seconds pause to collect, at most 100 events per request, 10 seconds per request, only 2xx is success, no redirects. Retries after 10 s, 1 min, 5 min, 30 min, 2 h, then every 6 h. Events older than 3 days are dropped.
- With `powcket dev`, only localhost, 127.0.0.1 and [::1] are called.
- Signing follows Standard Webhooks: headers `webhook-id`, `webhook-timestamp`, `webhook-signature`, secret `whsec_<base64>`, at most 5 minutes old.
- A webhook's secret is only in the answer that makes it. Answers never contain what a website answered, only its status.
- Every new `/api/` route goes in the table in `packages/server/test/permissions.test.ts`. Server tests that touch the database run through `describeEachDb`.

## Decisions this plan adds to the spec

- **New permissions** `content` and `contentDrafts`, for reading entries. Token scopes and roles that had `read` and `drafts` get them too, so nothing changes for them. A preview key has only these two, which keeps it out of the schema, its history and the media library.
- **`POST /api/preview`** takes `{ type, id? }` and answers `{ url }`, `{ needs: "page" }` (no `previewUrl`), `{ needs: "website" }` or `{ needs: "values", fields }`. Permission: `account`.
- **Messages:** page to admin `{ type: "powcket:ready" }`, admin to page `{ type: "powcket:changed", key }`.
- **Event ids** are sortable (UUIDv7, increasing within a process), which is also the sending order.
- **`webhook-id`** is `msg_` and the id of the first event in the request, so it stays the same when those events are sent again.
- **Events for files** are only recorded when a published entry uses the file.
- **The event types** live in `@powcket/schema` as types only, so the server and the SDK share them.

## Review Focus

1. **A slug changes while the preview is open:** the frame goes to the new address, and publishing reports `previousSlug` with the slug that was live, not the one of the last draft. Tested in Tasks 6 and 7.
2. **The preview stays open for more than an hour without edits,** then someone edits: the page refreshes with a key that works. Tested in Task 6.
3. **The website is down while something is published, and powcket restarts:** the event is still sent, once, after the website is back. Tested in Tasks 8 and 9.
4. **Someone publishes while a request is being sent:** the new event isn't lost or removed with the sent ones. Tested in Task 8.
5. **Values that are awkward in an address** (a title with `/`, `?`, `#`, spaces or Chinese characters): the address stays on the right page. Tested in Task 1.

## File Structure

```
packages/schema/src/preview.ts            checking and filling previewUrl
packages/schema/src/webhook.ts            event types
packages/schema/src/{parse,diff,validate,index}.ts
packages/sdk/src/preview.ts               previewKey, onPreviewChange
packages/sdk/src/webhooks.ts              readWebhook
packages/sdk/src/client.ts                the `preview` option
packages/server/src/auth/preview.ts       making and checking keys
packages/server/src/settings.ts           reading and writing one setting (from files/domain.ts)
packages/server/src/preview.ts            website address, an entry's address, allowed frames
packages/server/src/webhooks/
  events.ts       event ids, and recording an event for every webhook that is on
  webhooks.ts     the service: list, add, change, delete, status
  sign.ts         Standard Webhooks signature
  sender.ts       claiming, sending, retrying, dropping
packages/server/src/api/{preview,webhooks}.ts
packages/server/src/server.ts, api/{access,app,admin,content,files}.ts,
  auth/{auth,permissions,tables}.ts, content/store.ts, files/{files,domain}.ts
apps/admin/src/api/{preview,settings}.ts
apps/admin/src/preview/{usePreview.ts,PreviewPane.tsx}
apps/admin/src/settings/{PreviewSettings,WebhookSettings}.tsx
apps/admin/src/builder/{TypeSettings.tsx,PreviewUrlInput.tsx,draft.ts}, routes/{editor,settings}.tsx
```

---

### Task 1: `previewUrl` in the schema

**Files:**
- Create: `packages/schema/src/preview.ts`
- Modify: `packages/schema/src/{parse,diff,validate}.ts`
- Test: `packages/schema/test/{preview,diff}.test.ts`, `packages/server/test/{pull,apply}.test.ts`

**Interfaces:**
- Produces:
```ts
export const PREVIEW_FIELD_TYPES: readonly Field["type"][]   // text, slug, select, number, date
/** The names between braces, each once. */
export function previewFields(previewUrl: string): string[]
export function previewProblem(previewUrl: string, fields: Readonly<Record<string, { type: Field["type"] }>>): string | null
/** The address with the values filled in, or the fields that have none. */
export function fillPreviewUrl(previewUrl: string, entry: Record<string, unknown>): { address: string } | { missing: string[] }
/** https, or http on localhost, 127.0.0.1 and [::1]. */
export function isWebAddress(url: URL): boolean
```
- `ParsedEntity.previewUrl?: string`. New change `{ kind: "changePreview"; owner: Owner; from: string | undefined; to: string | undefined }`, in `DISPLAY_CHANGES`, described as `Change the preview page of "posts"`.

- [ ] **Step 1: Write the failing tests**

```ts
const fields = { title: { type: "text" }, slug: { type: "slug" }, no: { type: "number" }, body: { type: "richtext" } } as const

test.each(["/", "/news/{slug}", "/p?type=news&slug={slug}#{id}", "https://blog.example.com/{slug}", "http://localhost:3000/{no}"])(
  "%s is fine",
  (url) => expect(previewProblem(url, fields)).toBeNull(),
)
test.each([
  ["news/{slug}", "must start with / or be a complete address"],
  ["//evil.example/{slug}", "must start with / or be a complete address"],
  ["http://www.example.com/", "must start with / or be a complete address"],
  ["javascript:alert(1)", "must start with / or be a complete address"],
  ["https://{slug}.example.com/", "can only have fields after the domain"],
  ["/news/{sluug}", 'has no field "sluug"'],
  ["/news/{body}", `can't use "body": only text, slug, select, number and date fields fit in an address`],
  ["/news/{slug", "has a { or } that isn't around a field name"],
])("%s: %s", (url, problem) => expect(previewProblem(url, fields)).toContain(problem))

test("values are encoded, and zero is a value", () => {
  expect(fillPreviewUrl("/n/{title}/{no}", { title: "a/b? #1 報", no: 0 })).toEqual({ address: "/n/a%2Fb%3F%20%231%20%E5%A0%B1/0" })
  expect(fillPreviewUrl("/n/{title}/{slug}", { title: "", slug: null })).toEqual({ missing: ["title", "slug"] })
})
test("a value of dots can't lead to another page", () => {
  expect(fillPreviewUrl("/n/{title}/x", { title: ".." })).toEqual({ missing: ["title"] })
})
```

  Also: `parseSchema` reports these at `collections.news.previewUrl` and keeps `previewUrl` on the entity. In `diff.test.ts`, a changed `previewUrl` now gives `changePreview` (the test at line 69 expected no change). In `pull.test.ts`, a live edit of only `previewUrl` is pulled into the local file. In `apply.test.ts`, it applies without touching content.

- [ ] **Step 2:** Run `pnpm vitest run packages/schema packages/server/test/pull.test.ts packages/server/test/apply.test.ts`. Expected: FAIL, the module doesn't exist and no change is reported.
- [ ] **Step 3: Implement.** Browsers resolve `.` and `..` even when encoded, so a value of only `.` or `..` counts as missing.
- [ ] **Step 4:** Run the same command, then `pnpm check`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(schema): check and fill in preview pages`

---

### Task 2: Preview keys

**Files:**
- Create: `packages/server/src/auth/preview.ts`, `packages/server/src/settings.ts`
- Modify: `auth/{auth,permissions}.ts`, `api/{access,content}.ts`, `files/domain.ts`
- Test: `packages/server/test/{preview-key,permissions}.test.ts`, `test/access.ts`

**Interfaces:**
- Produces:
```ts
// settings.ts, moved from files/domain.ts
export function readSetting<T = string>(db: Kysely<any>, key: string): Promise<T | null>
/** Null removes it. */
export function saveSetting(db: Kysely<any>, key: string, value: unknown): Promise<void>
/** The stored value, or `make()` stored by whichever copy of the server is first. */
export function settingOnce(db: Kysely<any>, key: string, make: () => string): Promise<string>
// Auth
createPreviewKey(userId: string): Promise<string>
// Access
| { kind: "preview"; id: string }
```
- A key is `powcket_preview_<payload>.<signature>`: the payload is base64url of `{"u": userId, "e": expiry in ms}`, the signature is HMAC-SHA256 over it with the setting `previewSecret` (32 random bytes). `accessForToken` recognises the prefix, compares with `timingSafeEqual`, checks the expiry, and checks that the user exists.

- [ ] **Step 1: Write the failing tests** (`describeEachDb`)
  - A fresh key gives `{ kind: "preview", id }`. With `now` 59 minutes later it works, and 61 minutes later it is null.
  - Null for a changed payload, a changed signature, a key signed with another secret, `powcket_preview_` and `powcket_preview_x.y`. Null after `removeUser`.
  - Two `createAuth` on one database accept each other's keys.
  - `permissions.test.ts`: add the caller `preview` and the permissions `content` and `contentDrafts` (reads of content and singletons need `content`). A preview key gets 403 on `GET /api/schema`, `/api/schema/revisions`, `/api/files` and every write. It reads drafts through `content/posts` with `stage: "draft"`, also through `/query`.
- [ ] **Step 2:** Run `pnpm vitest run packages/server/test/preview-key.test.ts packages/server/test/permissions.test.ts`. Expected: FAIL, `createPreviewKey` is not a function.
- [ ] **Step 3: Implement.** The message for a refused key says "a preview key".
- [ ] **Step 4:** Run `pnpm check`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(server): add preview keys that only read content`

---

### Task 3: The website address, and where an entry's page is

**Files:**
- Create: `packages/server/src/preview.ts`, `packages/server/src/api/preview.ts`
- Modify: `api/{app,admin}.ts`, `files/domain.ts` (share the address check)
- Test: `packages/server/test/{preview-api,permissions,admin}.test.ts`

**Interfaces:**
- Consumes: `fillPreviewUrl`, `isWebAddress` (Task 1); `createPreviewKey`, `readSetting`, `saveSetting` (Task 2).
- Produces: `GET` and `PUT /api/settings/preview` (`manage`) with `{ url: string | null }`; `POST /api/preview` as under Decisions; `frameOrigins(db: Db, schema: ParsedSchema): Promise<string[]>`; `addAdminRoutes(app, dir, frames: () => Promise<string[]>)`.

- [ ] **Step 1: Write the failing tests**
  - `PUT` with `https://www.example.com` and with `https://www.example.com/` both store the origin. With a path, `http://www.example.com`, `ftp:` or a number: 422 at `url`. With the admin's own address (of the request or `--public-url`): 422. Null removes it. Another key in the body: 422.
  - `POST /api/preview` with `posts.previewUrl = "/posts/{slug}"` answers `{ needs: "website" }` before the address is set. After that, `url` is `https://www.example.com/posts/hello?powcket-preview=<key>`, and that key reads drafts. It uses the draft's slug when the published one differs.
  - An empty slug: `{ needs: "values", fields: ["slug"] }`. A type without `previewUrl`: `{ needs: "page" }`. An address with a query and a `#` keeps both, with the key in the query. A complete address works without the setting.
  - A singleton needs no `id`, and one that was never saved counts all its fields as empty. Unknown type or entry: 404. A token with any scope: 403.
  - `admin.test.ts`: the page's policy has `frame-src 'none'` without addresses. After saving it has `frame-src https://www.example.com` plus the origin of each complete `previewUrl`. `frame-ancestors 'none'` stays.
- [ ] **Step 2:** Run `pnpm vitest run packages/server/test/preview-api.test.ts packages/server/test/admin.test.ts`. Expected: FAIL with 404 and a missing `frame-src`.
- [ ] **Step 3: Implement.** The address is read for each page load, so it needs no restart. If that read fails, the admin page is still served, with `frame-src 'none'`.
- [ ] **Step 4:** Run `pnpm check`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(server): give an entry's preview address`

---

### Task 4: Preview in the SDK

**Files:**
- Create: `packages/sdk/src/preview.ts`
- Modify: `packages/sdk/src/client.ts`, `packages/sdk/package.json` (export `./preview`)
- Test: `packages/sdk/test/{preview.test.ts,client.test.ts,client.test-d.ts}`

**Interfaces:**
- Produces:
```ts
export function previewKey(address: string | URL | URLSearchParams | null | undefined): string | undefined
/** Returns a function that stops listening. */
export function onPreviewChange(powcketUrl: string, callback?: (key: string) => void): () => void
// ClientOptions
preview?: string | undefined
```

- [ ] **Step 1: Write the failing tests**
  - `previewKey` gives `"k"` for `"https://x.example/a?powcket-preview=k"`, `"/a?b=1&powcket-preview=k#c"`, a URL and URLSearchParams. Without it, with an empty one, or for null it gives undefined.
  - A client with `preview: "k"` and `token: "t"` sends `Bearer k`, and `stage: "draft"` in `find`, `findOne`, `count` and `get`. An explicit `stage: "published"` stays. With `preview: undefined` the requests are exactly as before. In `client.test-d.ts`, results have the same type with and without `preview`.
  - `onPreviewChange`, with stubbed `window`, `parent`, `location` and `history`: it posts `{ type: "powcket:ready" }` to the origin of `powcketUrl`. A `powcket:changed` message from that origin and from `parent` replaces the key in the address and reloads. With a callback it calls that instead. Another origin, another source or another type does nothing. It does nothing outside a frame and after stopping, and returns without an error where there is no `window`.
- [ ] **Step 2:** Run `pnpm vitest run packages/sdk`. Expected: FAIL, no `preview.ts`.
- [ ] **Step 3: Implement.** Replace the key with `history.replaceState`, then `location.reload()`, which keeps the scroll position.
- [ ] **Step 4:** Run `pnpm check`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(sdk): read drafts with a preview key`

---

### Task 5: Setting it up in the admin

**Files:**
- Create: `apps/admin/src/settings/PreviewSettings.tsx`, `apps/admin/src/builder/PreviewUrlInput.tsx`, `apps/admin/src/api/preview.ts`
- Modify: `routes/settings.tsx`, `api/settings.ts`, `builder/{TypeSettings.tsx,draft.ts}`
- Test: `apps/admin/test/{preview-settings.test.tsx,builder.test.tsx,draft.test.ts,settings.test.tsx}`

**Interfaces:**
- Consumes: `GET` and `PUT /api/settings/preview`, `POST /api/preview` (Task 3); `previewFields`, `PREVIEW_FIELD_TYPES` (Task 1).
- Produces: `previewSettingsQuery`, `savePreviewUrl(url: string | null)`, `requestPreview({ type, id? }): Promise<PreviewAnswer>`; `setTypeSettings` also takes `previewUrl`.

- [ ] **Step 1: Write the failing tests**
  - Settings has "Preview" for owners only. The box is labelled "Website address". Saving shows "Saved. Preview opens entries at https://www.example.com.", and the server's 422 shows under the box.
  - The builder shows "Preview page" for collections and singletons, not for blocks, with the placeholder `/news/{slug}`. A button for each usable field, such as "Add {slug}", inserts it at the cursor. A wrong name shows the issue under the box. Changing it counts as one change, and an empty box removes the setting.
  - `draft.test.ts`: `renameField` from `slug` to `address` turns `/n/{slug}` into `/n/{address}`. `deleteField` of a field used in it leaves `previewUrl`, so the schema's own issue shows and Save is blocked.
- [ ] **Step 2:** Run `pnpm vitest run apps/admin/test/preview-settings.test.tsx apps/admin/test/builder.test.tsx apps/admin/test/draft.test.ts apps/admin/test/settings.test.tsx`. Expected: FAIL, no "Preview".
- [ ] **Step 3: Implement.**
- [ ] **Step 4:** Run `pnpm check`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(admin): set the website address and preview pages`

---

### Task 6: The preview next to the editor

**Files:**
- Create: `apps/admin/src/preview/{usePreview.ts,PreviewPane.tsx}`
- Modify: `apps/admin/src/routes/editor.tsx`
- Test: `apps/admin/test/preview.test.tsx`

**Interfaces:**
- Consumes: `requestPreview` (Task 5), the messages under Decisions, `editor.entry.version`.
- Produces: `usePreview({ type, id, version, open })` and `<PreviewPane>`, in a lazy chunk.

- [ ] **Step 1: Write the failing tests** (the frame is a plain iframe in jsdom, and messages are dispatched by hand)
  - The button "Preview" shows only for a type with `previewUrl`, with `aria-pressed`. For a new entry that isn't saved yet, the pane says "The preview appears once this entry is saved." The open pane takes the place of the details panel, and the choice survives a reload of the admin (`localStorage`, which may be blocked).
  - The frame has the address from the server, a title such as "Preview of Spring opening", and `sandbox="allow-scripts allow-same-origin allow-forms allow-popups"`.
  - After a save, a page that sent `powcket:ready` gets `powcket:changed` with the new key, sent to the website's origin only, and the frame isn't replaced. Without `ready`, the frame loads again. `ready` from another origin is ignored. After the frame loads again, the page has to say `ready` again.
  - A changed slug gives the frame the new address. While saving fails or a conflict is open, nothing is requested.
  - The address is asked for again after 45 minutes (fake timers) without reloading the page, and the next save sends a key made after that.
  - `needs: "values"` shows "Fill in Slug to see the preview." `needs: "website"` shows owners a link to the setting, and editors "An owner has to set the website address first." A failed request shows its message and "Try again".
  - A `securitypolicyviolation` event for `frame-src` shows "The website address changed. Reload this page to see the preview." with a Reload key.
  - "Phone" gives the frame 390 pixels and "Desktop" the whole width, as a radio group. "Open" is a link with `target="_blank"` and `rel="noreferrer"`. Below 1100 pixels, the Preview button opens a new tab instead.
  - Above the frame: "Shows all drafts, also of other entries." Without `ready` there is a quiet hint: "Stays empty? Your website may not allow being shown here."
- [ ] **Step 2:** Run `pnpm vitest run apps/admin/test/preview.test.tsx`. Expected: FAIL, no "Preview" button.
- [ ] **Step 3: Implement.** In a narrow window, open the tab in the click itself and give it its address when the answer comes, because browsers block tabs opened later. Set its `opener` to null.
- [ ] **Step 4:** Run `pnpm check`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(admin): preview drafts on the website next to the editor`

---

### Task 7: Recording events

**Files:**
- Create: `packages/schema/src/webhook.ts`, `packages/server/src/webhooks/events.ts`
- Modify: `packages/schema/src/index.ts`, `auth/tables.ts`, `content/store.ts`, `files/files.ts`, `api/files.ts`
- Test: `packages/server/test/webhook-events.test.ts`

**Interfaces:**
- Produces:
```ts
// @powcket/schema
type Base = { id: string; at: string }
export type EntryEvent = Base & {
  event: "entry.published" | "entry.updated" | "entry.unpublished" | "entry.deleted"
  kind: "collection" | "singleton"
  type: string
  entry: { id: string; slug: string | null; previousSlug?: string }
}
export type FileEvent = Base & { event: "file.updated" | "file.deleted"; file: { id: string } }
export type TestEvent = Base & { event: "test" }
export type WebhookEvent = EntryEvent | FileEvent | TestEvent
// server
export type NewEvent = Omit<EntryEvent, "id" | "at"> | Omit<FileEvent, "id" | "at">
/** Writes an event for every webhook that is on, inside the caller's transaction. */
export type Recorder = (trx: Kysely<any>, event: NewEvent) => Promise<void>
/** `onRecorded` is called after each event, before its transaction ends. */
export function createRecorder(onRecorded?: () => void): Recorder
createStore(db, schema, options?: { record?: Recorder })
createFiles(db, storage, maxUpload, options?: { record?: Recorder })
files.setAlt(id, alt, options?: { isLive?: boolean })
files.remove(id, options?: { isLive?: boolean })
```
- Tables: `_webhooks` (`id`, `name`, `url`, `secret`, `enabled` integer, `createdAt`, `lastSentAt`, `failingSince`, `problem`, `attempts` integer, `nextAttemptAt`, `claimedUntil`, `droppedAt`) and `_webhook_events` (`id`, `webhookId`, `data` JSON, `createdAt`; primary key `id` and `webhookId`).

- [ ] **Step 1: Write the failing tests** (`describeEachDb`, with one webhook row that is on and one that is off)
  - The first publish gives `entry.published`, another `entry.updated`. Unpublishing gives `entry.unpublished` with the live slug, and publishing again `entry.published`. Deleting a live entry gives `entry.deleted`.
  - Deleting or unpublishing something that isn't live, creating and updating give nothing. A singleton has `kind: "singleton"`. A type without a slug field has `slug: null`.
  - Publish with slug `a`, save drafts with `b` and then `c`, publish: `slug: "c"`, `previousSlug: "a"`. With the same slug there is no `previousSlug`.
  - A publish refused for a missing field, and one that fails on a duplicate, leave no event. If recording throws, the entry isn't published.
  - Changing the alt text of a file gives `file.updated` only if a published entry uses it and the text differs. Deleting one a published entry uses gives `file.deleted`.
  - The webhook that is off gets nothing. 200 ids made at once are unique and in order.
- [ ] **Step 2:** Run `pnpm vitest run packages/server/test/webhook-events.test.ts`. Expected: FAIL, no table `_webhooks`.
- [ ] **Step 3: Implement.**
- [ ] **Step 4:** Run `pnpm check`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(server): record what changes on the live site`

---

### Task 8: Sending, and checking the signature

**Files:**
- Create: `packages/server/src/webhooks/{sign,sender}.ts`, `packages/sdk/src/webhooks.ts`
- Modify: `packages/sdk/package.json` (export `./webhooks`)
- Test: `packages/server/test/webhook-sender.test.ts`, `packages/sdk/test/{webhooks.test.ts,webhooks.test-d.ts}`

**Interfaces:**
- Consumes: the tables and types from Task 7.
- Produces:
```ts
/** "v1,<base64>" */
export function signWebhook(secret: string, id: string, timestamp: number, body: string): string
/** "whsec_" and 32 random bytes in base64. */
export function newWebhookSecret(): string
export type Sender = {
  /** Something was recorded: send it after the pause. */
  wake(): void
  /** Sends to one webhook right away, whenever its next try is. */
  sendNow(id: string): Promise<void>
  /** Sends only a test event. Null if it arrived, or what went wrong. */
  test(id: string): Promise<string | null>
  stop(): Promise<void>
}
export function createSender(
  db: Db,
  options: { localOnly: boolean; now?: () => Date; pauseMs?: number; pollMs?: number; timeoutMs?: number },
): Sender
// SDK
export class WebhookError extends Error {}
export function readWebhook(request: Request, secret: string | undefined): Promise<WebhookEvent[]>
```

- [ ] **Step 1: Write the failing tests** (the sender against a small `node:http` server that answers as told)
  - `signWebhook` gives the signature in the Standard Webhooks specification for its example secret, id, timestamp and body.
  - Three events within the pause arrive in one request, in order, as `{ "events": [...] }`, with a signature that `readWebhook` accepts, and are then gone from the table. 150 events arrive as 100 and 50.
  - An answer of 500 keeps them: `problem` is "it answered 500", `failingSince` is set, and the next tries are 10 seconds, 1 minute, 5 minutes, 30 minutes, 2 hours, 6 hours and 6 hours later. Success clears all of it and sets `lastSentAt`.
  - A 302 isn't followed ("it sent the request to another address"). No answer within the limit: "it didn't answer within 10 seconds". Nothing listening: "it couldn't be reached".
  - An event recorded while a request is on its way is still there after that request succeeds, and is sent next.
  - Two senders on one database send each event once. A claim left by one that crashed runs out after 60 seconds.
  - A new sender on the same database sends what an earlier one left. `stop()` during a request ends it without counting a failure.
  - Events older than 3 days are dropped and `droppedAt` is set. One failing webhook doesn't hold up another.
  - With `localOnly`, a webhook for `https://www.example.com` isn't called and its events stay. `http://localhost:…` is called.
  - SDK: it accepts a good request, also with several signatures in the header. It throws `WebhookError` for a wrong secret, a changed body, a timestamp 6 minutes old or ahead, missing headers, an undefined or malformed secret, and a body that isn't events. Types: after `event.event === "file.deleted"`, `event.file.id` is a string and `event.entry` doesn't compile.
- [ ] **Step 2:** Run `pnpm vitest run packages/server/test/webhook-sender.test.ts packages/sdk/test/webhooks.test.ts`. Expected: FAIL, modules missing.
- [ ] **Step 3: Implement.** Claim with one `UPDATE` where `claimedUntil` is null or past, and count the changed rows. Delete sent events by their ids, never by webhook. Log a webhook's first failure and its recovery by name, without its address, because the address of a build hook is a secret. A poll every 30 seconds finds what other copies left. Timers are `unref`ed.
- [ ] **Step 4:** Run `pnpm check`. Expected: PASS.
- [ ] **Step 5: Commit** `feat: send signed webhooks and try again when they fail`

---

### Task 9: Managing webhooks over the API

**Files:**
- Create: `packages/server/src/webhooks/webhooks.ts`, `packages/server/src/api/webhooks.ts`
- Modify: `server.ts`, `api/app.ts`, `test/access.ts`
- Test: `packages/server/test/{webhook-api,permissions}.test.ts`

**Interfaces:**
- Consumes: `createRecorder` (Task 7), `createSender`, `newWebhookSecret` (Task 8).
- Produces, all `manage`:
```ts
type Webhook = {
  id: string; name: string; url: string; enabled: boolean; createdAt: string
  lastSentAt: string | null; failingSince: string | null; problem: string | null; nextAttemptAt: string | null
  waiting: number; droppedAt: string | null
  /** Not called, because this is `powcket dev`. */
  skipped: boolean
}
GET    /api/webhooks                                → Webhook[], oldest first
POST   /api/webhooks { name, url }                  → 201 { webhook, secret }
PATCH  /api/webhooks/:id { name?, url?, enabled? }  → Webhook
POST   /api/webhooks/:id/secret                     → { webhook, secret }
POST   /api/webhooks/:id/test                       → { problem: string | null }
POST   /api/webhooks/:id/retry                      → Webhook
DELETE /api/webhooks/:id                            → null
```

- [ ] **Step 1: Write the failing tests** (`describeEachDb`)
  - A name has 1 to 60 characters. An address is `http:` or `https:`, has at most 2000 characters, and no user name or password in it. Otherwise 422 at that field. Unknown keys: 422. An unknown id: 404.
  - The secret is in the two answers that make it and never in the list.
  - Turning a webhook off, or deleting it, removes what was waiting. Changing the address clears the failure, so it is tried again soon.
  - With `startServer` and a small website: publishing over the API arrives there, signed, within a few seconds. Publishing answers before a slow website does. Content published while the site is down arrives after `close()` and a new `startServer`. With `schemaFile` set (dev), another host shows `skipped: true`, and its test answers "powcket dev only calls this computer".
- [ ] **Step 2:** Run `pnpm vitest run packages/server/test/webhook-api.test.ts packages/server/test/permissions.test.ts`. Expected: FAIL with 404.
- [ ] **Step 3: Implement.** One sender per server, made before the first `serveSchema` and kept through schema switches. `close()` stops it before the database closes.
- [ ] **Step 4:** Run `pnpm check`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(server): manage webhooks`

---

### Task 10: The Webhooks screen

**Files:**
- Create: `apps/admin/src/settings/WebhookSettings.tsx`
- Modify: `api/settings.ts`, `routes/settings.tsx`
- Test: `apps/admin/test/webhooks.test.tsx`

**Interfaces:**
- Consumes: the routes of Task 9, `ShowOnce`, `Confirm`, `formatUpdated`, `useFocusBack`.

- [ ] **Step 1: Write the failing tests**
  - Owners only. Empty: "No webhooks yet. Add one to tell your website when content changes."
  - Adding asks for Name and Address and shows the secret once, with Copy. A 422 shows under its box.
  - Each webhook says one of these in words: "Nothing sent yet.", "Working. Last sent 2 minutes ago.", "Failing since 09:12: it answered 500. 4 events are waiting. Next try in 5 minutes.", "Off.", "Not called from powcket dev." With `droppedAt` it also says "Some events were dropped after 3 days."
  - Send test shows "The test arrived." or "The test failed: it answered 404." Try now shows only while failing, and updates the status.
  - Edit changes name and address, and has the on/off switch and New secret, which asks first: "Your website refuses webhooks until it has the new secret." Delete asks first.
  - The list is asked for again every 10 seconds while the screen is open. Focus goes back to the button that opened a form.
- [ ] **Step 2:** Run `pnpm vitest run apps/admin/test/webhooks.test.tsx`. Expected: FAIL, no such screen.
- [ ] **Step 3: Implement.**
- [ ] **Step 4:** Run `pnpm check`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(admin): manage webhooks in settings`

---

### Task 11: End to end, measurements and docs

**Files:**
- Create: `apps/admin/e2e/{preview.spec.ts,webhooks.spec.ts,website.ts}`
- Modify: `apps/admin/e2e/{powcket.schema.ts,a11y.spec.ts,support.ts}`, `README.md`, `docs/measurements.md`, `docs/superpowers/specs/2026-12-12-powcket-v1-design.md`

- [ ] **Step 1: Write `website.ts`,** a `node:http` server on port 4460 that uses the real SDK, bundled for the browser with the bundler Vite brings. Its pages: `/news/{slug}` drawn on the server, `/static?slug={slug}` drawn in the browser, `/plain/{slug}` without `onPreviewChange`, `/escape` that tries `top.location = …`, and `/hook` that keeps the webhooks it checked with `readWebhook`.
- [ ] **Step 2: Write the tests**
  - Set the website address and the preview page by clicking, open an entry, choose Preview, and see the draft's title in the frame. Type, and see it change without losing the scroll position. The same with the page drawn in the browser, and with `/plain`, which loads again.
  - A draft that was never published shows. Change the slug: the frame follows. Choose Phone: the frame is 390 pixels wide. Open it in a new tab: it shows the draft. `/escape` leaves the admin where it is.
  - Without the key, the page doesn't show the draft.
  - Add a webhook, send a test, select 3 entries and publish them: `/hook` gets 3 events in one request. Stop the website, publish, see "Failing since", start it, choose Try now: the event arrives.
  - `a11y.spec.ts`: the preview pane, the Preview and Webhooks settings and the builder's box, in both themes, with screenshots.
- [ ] **Step 3:** Run `pnpm --filter admin e2e`. Expected: PASS. Look at the new screenshots. Fix a problem by first adding a failing test to the task that owns it.
- [ ] **Step 4: Measure** with the method in `docs/measurements.md`: idle memory and start time, without webhooks and with one, and the size of the new chunks and of the main one.
- [ ] **Step 5: Document** what the spec's "Documentation" section lists. Include where a key in an address can end up, that preview pages mustn't be cached, the note about missing values from "Calls to check", and one example each for a server and a static page, without a framework.
- [ ] **Step 6:** Run `pnpm build && pnpm check && node examples/quickstart/main.ts`. Expected: PASS.
- [ ] **Step 7: Commit** `docs: describe live preview and webhooks`
