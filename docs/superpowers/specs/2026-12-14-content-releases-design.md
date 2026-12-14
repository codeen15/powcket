# Content releases

This builds on the v1 design (`2026-12-12-powcket-v1-design.md`) and the designs of milestones 4 to 7, which still hold except where this one says otherwise. Today each entry is published on its own, by its Publish button, by the bulk action in a list, or by `POST /api/content/:name/:id/publish`.

**Status:** draft, waiting for approval.

"Release" here always means a group of content changes. It has nothing to do with releasing powcket itself (`docs/releasing.md`). The user-facing docs page is called `docs/content-releases.md` so the two don't get mixed up.

## Intent

Editors collect changes to many entries under a name, such as "Spring launch", and publish them all at once, either straight away or at a time they choose. The website never shows half of a launch.

**Why:** a campaign, a menu change or a rebrand touches many pages that have to change together, often at a set time (such as 09:00 on Monday). Today someone has to click Publish on each entry, one after another, at that time.

## Decided by you

- A release is a named group of entries whose drafts are published together, with **Publish now** or **Schedule…**.
- **A:** a release publishes each entry's **latest draft** at the moment it goes out, not the draft as it was when the entry was added. The editor makes this visible with a banner.
- An edit that isn't in any release stays a draft until someone publishes that entry, the same as today. Releases are optional.
- While an entry is in a release, publishing it on its own is a deliberate step ("Publish now, outside *Spring launch*"), which takes it out of the release.
- An entry can be in only one release at a time (the simple version, not a separate copy of the entry for each release).

Everything else is my call. The ones most worth checking are under "Calls to check".

## Goals

- Create a release by name, add and remove entries (collections and singletons), and publish it now or at a scheduled time.
- A release can also **unpublish** entries, so a launch can take old pages down as it puts new ones up.
- Publishing a release is all or nothing: one database transaction.
- Scheduled releases go out within about a minute of their time, on one copy of the server only, even when several copies share a database. If no server is running at that time, the release goes out as soon as one starts.
- Editors, owners and `write` tokens can do everything here. Tokens use the API.
- A published release stays as a record: what went out, when, and who published or scheduled it.

## Non-goals

- More than one release per entry, or separate drafts for each release.
- A preview that shows only one release's drafts. Preview keeps showing every draft, as today.
- Methods in the SDK. The API is documented and enough for scripts. SDK methods can come later.
- Rolling back a published release.
- Repeating schedules, or approvals before something goes out.
- New webhook events. A release sends the same `entry.*` events as publishing each entry. They're recorded in one transaction, and the sender sends up to 100 events per request, so a release of up to 100 entries is one request and one rebuild.
- Telling people outside the admin that a scheduled release failed (email and so on).

## Anti-goals (it has failed if)

- Part of a release is live and part isn't, for any length of time.
- A scheduled release is published twice, or by two copies of the server at once.
- An edit goes live through a release without the editor having been told, in the editor, that the entry is in one.
- Someone loses a draft because a release failed or was deleted.
- A release silently skips an entry that it should have published.
- Releases slow down normal editing and publishing when nobody uses them.

## Approaches considered

| Approach | Trade-off | Result |
|---|---|---|
| A. A release lists entries, and publishes each one's latest draft through the store's existing publish step, in one transaction | Fits the one-draft-per-entry storage. Small change to the store. An edit made after adding goes out with the release | **Picked** |
| B. Entries are locked while in a release | Nothing changes unseen, but fixing a typo means taking the entry out first | Rejected by you |
| C. A release remembers each entry's version and refuses if it changed | Safe, but a scheduled release can fail at 09:00 with nobody there | Rejected by you |
| D. A separate draft copy of each entry per release | The proper version of "one entry in several releases", but touches storage, queries, preview and conflict handling | Rejected for now (non-goal) |

For scheduling there was one sensible way, the same one the webhook sender uses: the database holds what is due, and each copy of the server checks it and claims a release before publishing it. A job queue would be one more thing to run.

## What people see

### Releases page

A **Releases** item in the sidebar, after the content types, for everyone who can edit content.

```
Releases                                                       [New release]
+------------------------------------------------------------------------------+
| Spring launch       Scheduled  Mon 16 Mar, 09:00 (GMT+8)   12 entries        |
| Footer rewrite      Open                                    3 entries         |
| Winter menu         Failed     2 entries need a value                         |
| Black Friday        Published  Fri 28 Nov, 00:00 by Aina    25 entries        |
+------------------------------------------------------------------------------+
```

- Open, scheduled and failed releases come first, ordered by schedule and then by name. Published ones follow, newest first.
- **New release** asks for a name (required, up to 80 characters, and unique among releases that aren't published yet), then opens the release.
- The sidebar item shows a count when a release has failed, so it's seen.

### A release

```
Releases > Spring launch   ● Scheduled for Mon 16 Mar, 09:00 (GMT+8)   [Unschedule] [Publish now]
+------------------------------------------------------------------------------+
| News     Spring opening      Publish     Changed since added       [Remove]  |
| News     Old winter hours    Unpublish                             [Remove]  |
| Pages    Menu                Publish     ⚠ Price needs a value      [Remove]  |
| Settings Site settings       Publish                               [Remove]  |
+------------------------------------------------------------------------------+
Scheduled by Aina on Fri 13 Mar. Rename · Delete release
```

- Each row: type, title (linking to the editor), what the release does to it (**Publish** or **Unpublish**), and notes:
  - **Changed since added**: the draft was saved after the entry was added. This is what decision A makes visible here.
  - **Needs a value**: the draft would fail the required-field check today. Shown before publishing, so problems are found early.
  - **Nothing to publish**: a Publish row whose draft is already live, unchanged. It does nothing and is allowed.
- **Publish now** asks for confirmation ("Publish 12 changes now? Visitors see them at once."), then publishes.
- **Schedule…** asks for a date and time in the browser's time zone, and shows that zone. A time in the past is refused. A scheduled release can be **Unscheduled** (back to Open) or rescheduled.
- Entries can still be added to a scheduled release, and they go out with it.
- **Delete release** is allowed unless it's published. Its entries leave it, and their drafts stay as they are.
- A release can't be published or scheduled while it's empty.
- A published release is read only. It lists what went out, as what it did, and says who published it (or "Scheduled by Aina" for a scheduled one) and when, including "late" if it went out more than a few minutes after its time because no server was running.

### In the editor

Next to Publish there is a release control:

- **Not in a release:** **Add to release…** opens a short list of open and scheduled releases, plus "New release…", and a choice of Publish or Unpublish (Unpublish only for entries that are live).
- **In a release:** a banner above the fields:

  ```
  In Spring launch, scheduled for Mon 16 Mar, 09:00. Your edits go live with it.   [Open release] [Remove from release]
  ```

  For an Unpublish row: "Spring launch will unpublish this entry on Mon 16 Mar, 09:00."
- **Publish** becomes **Publish now, outside Spring launch**. It asks to confirm, then publishes the entry and takes it out of the release. **Unpublish** works the same way.
- Deleting the entry also takes it out of its release. Its confirmation says so.

### In a list

The bulk actions of a list gain **Add to release…**, with the same picker. Entries that are already in another release are listed in the confirmation, and are moved to the chosen one.

## How it behaves

### Storage

Two new system tables, created like the others (`createAuthTables` in `packages/server/src/auth/tables.ts`):

- `_releases`: `id`, `name`, `status` (`open`, `scheduled`, `publishing`, `published`, `failed`), `publishAt` (UTC, when scheduled), `scheduledBy`, `publishedAt`, `publishedBy`, `problems` (JSON, when failed), `claimedUntil`, `createdAt`, `createdBy`.
- `_release_items`: `releaseId`, `entityId`, `entryId`, `action` (`publish` or `unpublish`), `addedAt`, `addedBy`, and `active`.
  - Items point at the **entity's id**, not its name, so renaming a collection in the builder keeps them.
  - "One release per entry" is a unique index on `(entityId, entryId, active)`. `active` is `1` while the release isn't published, and becomes null when it is. Nulls don't clash in SQLite or PostgreSQL, so published releases keep their items as a record without blocking the entry from joining a new release. This holds across copies of the server without extra locking.
  - Published items also store the version that went out, for the record.

### Publishing a release

- In one transaction:
  1. Check that the release is still in the state the caller expected (`publishing` for the copy that claimed it, or not published for Publish now). This keeps a slow copy whose claim ran out from publishing it a second time.
  2. Check every item first (required fields, links), and collect all the problems before writing anything. PostgreSQL aborts a transaction on its first error, so problems can't be gathered by trying each write. If there are any, nothing is written, and the release is marked failed with each item's problems.
  3. Remove the published rows of all items, then write the new ones. Doing all the removals first means entries in one release can swap unique values, such as two slugs, without clashing halfway through.
  4. This runs the same steps as the store's publish and unpublish, without the version check (decision A).
- A unique value can still clash with an entry outside the release. The transaction then fails, and the release is marked failed with that problem. Nothing goes live.
- A failed release can be published again or rescheduled once the problems are fixed.
- Items whose entry or type no longer exists are left out and listed on the published release as "deleted before publishing". That's the only thing a release skips, and it says so.
- A Publish row whose draft is already live and unchanged does nothing and sends no event.
- Webhook events are recorded in the same transaction, as for single publishes.
- The store gains the ability to run these steps inside a transaction it's given, because today each `publish` opens its own (`write` in `packages/server/src/content/store.ts`). Publishing uses the schema that's being served at that moment, so a release published right after a live schema edit follows the new schema.

### Publishing an entry on its own

Publishing, unpublishing or deleting an entry that is in a release, by any route (the admin, the bulk action or the API), takes it out of the release in the same transaction. The admin asks first, as described above. The API doesn't ask, and its answers don't change shape. A script that needs to know can read the release first. (My call: answers stay `{ data }` with the entry, as today, because the SDK only returns `data`, and a published entry never carries draft-only fields.)

### Scheduling

- Each copy of the server checks for due releases every 15 seconds, and sets a timer for the next one it knows of. It doesn't check at all while no release is scheduled (it reads one row per check).
- To publish a due release, a copy sets it from `scheduled` to `publishing`, with `claimedUntil` a minute ahead, in one conditional update. Only the copy whose update changed the row publishes it. A claim that has run out (a copy crashed mid-way) can be taken over. Because publishing is a single transaction, a crash never leaves half of it live.
- `powcket dev` runs the scheduler too, against its own database. Its webhooks still only call this computer, as today.

### Permissions and API

Managing releases needs `write`. Reading them needs `contentDrafts`. Owners, editors and `write` tokens can do everything. Preview keys can't see releases.

| Route | Does |
|---|---|
| `GET /api/releases` | Lists releases, with item counts |
| `POST /api/releases` | Creates one: `{ name }` |
| `GET /api/releases/:id` | One release, with its items and their notes |
| `PATCH /api/releases/:id` | Renames: `{ name }` |
| `DELETE /api/releases/:id` | Deletes one that isn't published |
| `PUT /api/releases/:id/items` | Adds or moves an entry: `{ type, id, action }`. Moving out of another release is allowed |
| `DELETE /api/releases/:id/items/:type/:entryId` | Removes an entry |
| `POST /api/releases/:id/publish` | Publishes now |
| `POST /api/releases/:id/schedule` | `{ at }` (an ISO time with zone, in the future). Schedules or reschedules |
| `POST /api/releases/:id/unschedule` | Back to open |
| `GET /api/releases/entry/:type/:entryId` | The release an entry is in, `{ id, name, status, action, publishAt }`, or null. The editor reads this for its banner |

Entries themselves don't change. A `release` key on entries would clash with a field named `release`, which schemas can have today. Reserving the name would break existing schemas. (My call.)

Preview keys can't read any release route, although they can read drafts.

Answers and errors follow the existing API conventions (`{ data }`, `ApiError` codes). Changing a published release is `conflict`.

## Testing

- Store and release logic against SQLite and PostgreSQL, as other server tests do: all or nothing on a failing item, the latest draft going out, unpublish items, skipped deleted entries, one release per entry, renames of a collection keeping items.
- Scheduling with an injected clock: one copy publishes a due release, two copies on one database publish it once, a run-out claim is taken over, a missed time is published on start.
- Admin end-to-end: make a release from the editor, see the banner, publish now, schedule, and the failed state. New screenshots for the Releases page and a release, light and dark, like the others.

## Calls to check

1. **Unpublish rows** are included, so a launch can take old pages down. Without them, the scope is smaller.
2. **Editors can publish and schedule releases,** because they can already publish single entries. If only owners should, that's one permission.
3. **A failed scheduled release is only shown in the admin** (the sidebar count and the Releases page). Nobody is emailed.
4. **Entries can be added to a release after it's scheduled.**
5. **Bulk "Add to release…" in lists** is in. It could wait.
6. **No SDK methods yet,** only the API.
7. **The direct-publish rule applies to the API too**, silently: publishing an entry by API takes it out of its release, and the answer doesn't say so. The alternative is refusing with `conflict` until it's removed, which is safer for scripts but more work for them.
8. **Entries don't gain a `release` key.** The editor asks a separate route, so no field name becomes reserved.

## Left to the builder

Component structure in the admin, exact wording beyond what's quoted, the check interval within reason, how notes are computed (in one query or a few), and the date picker.
