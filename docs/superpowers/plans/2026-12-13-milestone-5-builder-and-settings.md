# Milestone 5: Content Type Builder and Settings Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Owners define collections, singletons, block types and fields by clicking. Changes save to the schema file in dev, or apply as live edits in production after an unlock. Owners also manage the team, invites and tokens in the admin, and everyone manages their own account.

**Architecture:** `@powcket/schema` gains `label`, id generation (moved from the server), order-aware comparison, display-only change kinds and order-aware merging. The server gains a lock stored in the database, a `schema` permission for owners, and a `SchemaControl` that previews and applies a schema change: it writes the file in dev and records a live revision in production. It also starts on the newest live schema after a plain restart, and follows revisions written by other copies. The admin gains a lazy-loaded builder that keeps a working copy of the schema in the browser, checks it with `parseSchema`, and saves it in one step after a summary. It also gains four settings screens over the existing account routes.

**Tech Stack:** As milestone 4. No new dependencies. The builder reuses `@dnd-kit` for reordering fields and `loadIcon`'s lazy import of `@phosphor-icons/react` for the icon picker.

**Spec:** `docs/superpowers/specs/2026-12-13-milestone-5-builder-and-settings-design.md`, on top of `docs/superpowers/specs/2026-12-13-milestone-4-admin-content-design.md` and `docs/superpowers/specs/2026-12-12-powcket-v1-design.md`. Mockup: the builder screen in `docs/superpowers/mockups/2026-12-13-admin-editor-and-builder.html`.

## Global Constraints

- All constraints from the earlier plans still apply. This includes the milestone 4 ones: tokens only, WCAG AA in both themes, full keyboard use, visible focus, reduced motion, and status never shown by colour alone.
- `@powcket/schema` and `@powcket/sdk` stay MIT and never import from AGPL packages. Code moved into `@powcket/schema` must not import from the server.
- Only owners reach the builder and the Team, Invites and Tokens screens. The server checks again on every request, through the new `schema` permission (owners only, never tokens) or the existing `manage` permission.
- Every new or changed API route is tested against every role and token scope (extend `packages/server/test/permissions.test.ts`).
- Schema changes are never written without a summary the owner confirmed. Lost content needs the "Delete this content" tick, and also needs the type's name typed when more than 10 entries are affected.
- One save is one file write in dev, or one `live` revision in production.
- Copy is sentence case with plain verbs. These exact strings come from the spec:
  - Locked banner: "Locked in production. Content types match the deployed schema file. Unlock to edit them here, then run powcket pull to bring the changes into your code."
  - Unlocked banner: "Unlocked by {name}. Changes apply to the live site when you save. Run powcket pull to bring them into your code."
  - Unlock confirmation: "Edits made here apply to the live site at once. Developers need to run powcket pull before their next deploy."
  - Dev header: "Changes are saved to {file name}"
  - Rename note: "Renaming keeps existing values. Code that uses the old name needs updating."
  - File changed: "The schema file changed on disk. Reload to see the latest version."
  - Remove user: "Remove {name}? They can no longer log in. Their saved work stays."
  - Show-once note: "It can't be shown again."
  - Scopes: "Read: published content, for a website." "Drafts: also unpublished drafts, for previews and powcket pull." "Write: also create, change and delete content, for scripts and imports."
- Other copies of the server check for a newer revision every 3 seconds.

## Decisions this plan adds to the spec

- **Ids are made in the browser.** `fillMissingIds` and a `newId` generator move from `packages/server/src/schema-file/write.ts` to `@powcket/schema` (`src/ids.ts`, exported from `validate`). The builder gives each new type and field an id when it is created, so selection and references survive renames. The server still runs `fillMissingIds` on every saved schema, as the spec says.
- **`label`** is an optional string of 1 to 60 characters on collections, singletons, blocks and fields.
- **The builder's address** is `/admin/content-types?type=collections.news&field=category`. A single route keeps the working copy mounted while the selection changes.
- **The builder reads its state from a new route,** `GET /api/schema/state`. `GET /api/schema` stays exactly as it is, so the SDK and `powcket types --url` don't change.
- **The lock** lives in a new `_settings` table (`key` text primary key, `value` JSON text), under the key `schemaLock`. No row means locked.
- **New error codes,** all 409: `locked`, `file_changed`, `losses_changed`, `destructive`, `blocked`, `unpulled`. A stale base revision reuses `stale`. Plans travel in the error's `extra` as `plan`.
- **Invite links are built by the server.** `POST /api/invites` also returns `link`, made with `joinLink(publicUrl ?? request origin, code)`.
- **The builder page and the settings screens are lazy chunks,** like the rich text editor.

## Review Focus

1. **Renaming a type or field that others refer to** (a relation's `to`, a blocks field's `allow`, a slug's `from`): the working copy updates every reference, so the schema stays valid and the summary shows a rename, not a delete and add. Tested in Task 7.
2. **Labels that don't make a clean name** ("123 Price", "Café menu", "ID", or a block field labelled "Type"): the derived name is a valid identifier where one exists ("price", "cafeMenu"). A reserved or empty name shows the parse issue next to the field, and Save stays disabled. Tested in Task 7.
3. **The same owner in two tabs:** the second tab's save answers `stale`. The builder says the schema changed and offers Reload. It never overwrites the first save. Tested in Task 11.
4. **The lock changes while the builder is open** (another owner locks it, or a deploy restarts the server): Save answers `locked`. The builder switches to the locked banner and keeps the unsaved changes visible, rather than discarding them silently. Tested in Task 11.
5. **Deleting something others depend on:** deleting a slug's source field clears `from` on that slug. Deleting a select's last option shows the issue. Deleting a block type removes it from every `allow` list. Deleting a collection that relations point to is refused, with their names. Tested in Task 7.

## File Structure

```
packages/schema/src/define.ts            label on Common, EntityDef, BlockDef
packages/schema/src/parse.ts             label in shapes; ParsedEntity/ParsedBlock gain label, icon
packages/schema/src/ids.ts               fillMissingIds, newId, randomCharacters (moved from the server)
packages/schema/src/validate.ts          exports ids.ts
packages/schema/src/diff.ts              reorder, relabel and changeIcon changes
packages/schema/src/merge.ts             sameSchema notices field order; field order merges
packages/server/src/schema-file/write.ts imports ids from @powcket/schema
packages/server/src/migrate/revisions.ts randomCharacters from @powcket/schema; latestRevision
packages/server/src/migrate/content.ts   withChangedFields skips display-only changes
packages/server/src/migrate/apply.ts     records every deployed file; startSchema; checkSchema source; base and beforeExecute
packages/server/src/migrate/lock.ts      _settings table, readLock, setLock
packages/server/src/schema-control.ts    SchemaControl: state, check, save, setLocked
packages/server/src/auth/permissions.ts  the schema permission
packages/server/src/errors.ts            new 409 codes
packages/server/src/api/access.ts        PUT in Method
packages/server/src/api/schema.ts        state, check, save, lock and unlock routes
packages/server/src/api/auth.ts          invite link
packages/server/src/server.ts            uses startSchema and SchemaControl; follows other copies; behindLive
packages/server/src/cli/start.ts         pull reminder when behind live edits
packages/server/src/cli/dev.ts           gives the server a SchemaFileLink

apps/admin/src/api/schema.ts             getSchemaState, checkSchemaChange, saveSchemaChange, lockSchema, unlockSchema
apps/admin/src/api/settings.ts           users, invites, tokens, account
apps/admin/src/builder/draft.ts          the working copy: pure operations on SchemaDef
apps/admin/src/builder/names.ts          nameFromLabel
apps/admin/src/builder/BuilderPage.tsx   layout, working copy state, leave guard
apps/admin/src/builder/TypeList.tsx      left column
apps/admin/src/builder/TypeSettings.tsx  label, name, icon, delete
apps/admin/src/builder/FieldList.tsx     middle column, sortable
apps/admin/src/builder/FieldSettings.tsx right column, options per type
apps/admin/src/builder/AddFieldMenu.tsx  field types with descriptions
apps/admin/src/builder/IconPicker.tsx    searchable icon grid
apps/admin/src/builder/LockBanner.tsx    dev header, locked and unlocked banners
apps/admin/src/builder/SaveBar.tsx       unsaved count, Discard, Save changes
apps/admin/src/builder/SaveDialog.tsx    the summary and confirmation
apps/admin/src/routes/content-types.tsx  the builder route (replaces the placeholder)
apps/admin/src/routes/settings.tsx       settings layout and its four child routes
apps/admin/src/settings/{AccountSettings,TeamSettings,InviteSettings,TokenSettings,ShowOnce}.tsx
apps/admin/src/components/Shell.tsx      Settings item
apps/admin/e2e/{builder,production,settings}.spec.ts
```

---

### Task 1: Labels and ids in the schema package

**Files:**
- Create: `packages/schema/src/ids.ts`, `packages/schema/test/ids.test.ts`
- Modify: `packages/schema/src/define.ts`, `packages/schema/src/parse.ts`, `packages/schema/src/validate.ts`, `packages/server/src/schema-file/write.ts`, `packages/server/src/migrate/revisions.ts`
- Test: `packages/schema/test/parse.test.ts`, `packages/schema/test/infer.test-d.ts`

**Interfaces:**
- Produces:
  - `label?: string` on `Common`, `EntityDef` and `BlockDef`.
  - `ParsedEntity` and `ParsedBlock` gain `label?: string; icon?: string`. `ParsedField` carries `label` through its spread.
  - In `ids.ts`, exported from `@powcket/schema/validate`:
    - `fillMissingIds(schema: SchemaDef): { schema: SchemaDef; added: string[] }`, with today's behaviour unchanged;
    - `newId(prefix: "c" | "s" | "b" | "f", taken: Set<string>): string`, which adds the id to `taken`;
    - `randomCharacters(length: number): string`.

- [ ] **Step 1: Write the failing tests.**
  - `parse.test.ts`:
    - `"accepts labels on types and fields"` parses a schema with `label: "Published at"` on a field, a collection, a singleton and a block. `parsed.entities.get("posts")!.label` is the label, and so is `!.icon`.
    - `"rejects empty and long labels"`: `label: ""` and a 61-character label each give an issue at `collections.posts.label` or `….fields.title.label`.
  - `ids.test.ts`:
    - `"newId makes unique ids with the prefix"`: 200 calls with one `taken` set give 200 distinct ids matching `/^f_[a-z0-9]{6}$/`.
    - `"fillMissingIds fills only what is missing"` is moved from the server's schema-file tests if one exists there, otherwise written here. It checks that `added` lists `collections.posts` and `collections.posts.fields.title`.
  - `infer.test-d.ts`: a schema with labels infers the same entry type as one without (`expectTypeOf<…>().toEqualTypeOf<…>()`).
- [ ] **Step 2: Run** `pnpm vitest run packages/schema`. Expected: the new tests FAIL.
- [ ] **Step 3: Implement.** Add `label: z.string().min(1).max(60).optional()` to the field, entity and block shapes. Copy `label` and `icon` onto the parsed entities and blocks. Move `fillMissingIds`, `newId` and `randomCharacters` into `ids.ts` unchanged, except that `newId` is exported. `write.ts` and `revisions.ts` import them from `@powcket/schema/validate`, and `write.ts` no longer defines them.
- [ ] **Step 4: Run** `pnpm vitest run packages && pnpm typecheck`. Expected: PASS, with the server tests unchanged.
- [ ] **Step 5: Commit** `feat(schema): add labels, and move id generation into the schema package`.

### Task 2: Field order, labels and icons count as changes

**Files:**
- Modify: `packages/schema/src/diff.ts`, `packages/schema/src/merge.ts`, `packages/server/src/migrate/content.ts`, `packages/server/src/migrate/plan.ts` (only if `droppedId` needs narrowing)
- Test: `packages/schema/test/diff.test.ts`, `packages/schema/test/merge.test.ts`, `packages/server/test/migrate.test.ts`

**Interfaces:**
- Consumes: `label` and `icon` on parsed types (Task 1).
- Produces: `Change` gains three kinds, each described by `describeChange` as shown:

  | Change | Description |
  |---|---|
  | `{ kind: "reorder"; owner: Owner; field?: ParsedField }` (no `field`: the owner's fields; with `field`: that select's options) | `Reorder the fields of "news"`, or `Reorder the options of "category" in "news"` |
  | `{ kind: "relabel"; owner: Owner; field?: ParsedField; from: string \| undefined; to: string \| undefined }` | `Change the label of "category" in "news" to "Topic"`, or `Remove the label of "news"` |
  | `{ kind: "changeIcon"; owner: Owner; from: string \| undefined; to: string \| undefined }` | `Change the icon of "news"` |

  `Conflict` paths for order are `${group}.${name}.fields`.

- [ ] **Step 1: Write the failing tests.**
  - `diff.test.ts`:
    - `"reports reordered fields once per type"`: swapping two fields of `posts` gives exactly `[{ kind: "reorder", owner: posts }]`. Adding a field at the end gives no `reorder`, because only the order of fields present on both sides counts.
    - `"reports reordered select options, not a field change"`.
    - `"reports label and icon changes"`.
    - `"a select option change with a new order is only a changeField"`.
  - `merge.test.ts`:
    - `"sameSchema notices field order"`: true for different key order of `collections` and of settings inside a field; false for different field order.
    - `"a live reorder survives a pull when the file did not reorder"`, including a field the file added, which comes last.
    - `"both sides reordering the same fields differently is a conflict"` at `collections.posts.fields`, with `live` and `local` as arrays of field names. With `prefer: "live"` it takes live's order.
    - `"labels merge like other settings"`: a live label change and a local unrelated change both survive.
  - `migrate.test.ts` (both databases): `"reordering fields and changing labels changes no content and loses nothing"` applies such a change to a table with entries. The plan has no losses, the entries are unchanged, and a revision is recorded.
- [ ] **Step 2: Run** `pnpm vitest run packages/schema packages/server/test/migrate.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.**
  - `canonical` in `merge.ts` keeps entry order for objects under a `fields` key and sorts every other object.
  - `diffSchemas` compares the order of the shared field ids (and of option values when the option sets are equal), and compares `label` and `icon`.
  - `withChangedFields` skips `reorder`, `relabel` and `changeIcon`, so they never scan or convert entries.
  - `mergeSchemas` decides field order per owner present on both sides:
    - Call a side "reordered" if its order of the ids it shares with base differs from base's.
    - Only live reordered: take live's order, then append local-only fields.
    - Both reordered: if their orders of the shared ids still differ, use `choose`.
    - Otherwise: today's order.
- [ ] **Step 4: Run** `pnpm vitest run packages && pnpm typecheck`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(schema): count field order, labels and icons as schema changes`.

### Task 3: Restarting after live edits

**Files:**
- Modify: `packages/server/src/migrate/apply.ts`, `packages/server/src/migrate/revisions.ts`, `packages/server/src/server.ts`, `packages/server/src/cli/start.ts`
- Test: `packages/server/test/apply.test.ts`, `packages/server/test/cli.test.ts`

**Interfaces:**
- Produces:
  - `latestRevision(db: Kysely<any>, kind: Db["kind"]): Promise<{ id: string; schema: SchemaDef } | null>` in `revisions.ts`. It reads only the newest row.
  - `checkSchema(db: Db, next: SchemaDef, source: Revision["source"] = "file"): Promise<MigrationPlan>`.
  - `startSchema(db: Db, file: SchemaDef, options: { allowDestructive?: boolean }): Promise<{ plan: MigrationPlan; schema: SchemaDef; behindLive: boolean }>` in `apply.ts`. `schema` is the schema now in force.
  - `RunningServer` gains `behindLive: boolean`.
- Rules (from the spec):
  - `applySchema` with `source: "file"` records a `file` revision when the database already matches but the newest `file` revision differs from `next` (compared with `sameSchema`).
  - `startSchema`: if the file equals the newest `file` revision and a `live` revision comes after it, start on the newest revision's schema, changing nothing but `upgradeTables`, with `behindLive: true`. Otherwise use `applySchema(…, { source: "file" })`, whose `unpulled` guard is unchanged.

- [ ] **Step 1: Write the failing tests** in `apply.test.ts`, on both databases:
  - `"a deploy that matches the database is still recorded"`: apply F0, then apply live L1, then apply F1 (L1's schema with `pulledRevision: L1.id`). The last revision is a `file` revision.
  - `"a plain restart after live edits starts on the live schema"`: F0, then L1, then `startSchema(db, F0)` gives `behindLive: true` and `schema` equal to L1's, with no new revision.
  - `"a restart after pull-and-deploy, then another live edit, still starts"`: the builder check's sequence F0, L1, F1, L2, then `startSchema(F1)` gives L2's schema.
  - `"a deploy with its own changes is refused until pulled"`: F0, L1, then F2 (F0 plus a field, without `pulledRevision`) throws `MigrationError` with reason `unpulled`, and the database is untouched.
  - `"rolling back to an older file is refused"`: F0, L1, F1, L2, then `startSchema(F0)` throws `unpulled`.
  - `"powcket check still fails while live edits are unpulled"`: `checkSchema(db, F0)` after L1 throws `unpulled`.
  - In `cli.test.ts`, `"start reminds to pull when behind live edits"`: output contains `Run powcket pull`.
- [ ] **Step 2: Run** `pnpm vitest run packages/server/test/apply.test.ts packages/server/test/cli.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** `latestRevision`, the recording rule, `startSchema` and `checkSchema`'s `source`. `startServer` uses `startSchema` and serves `started.schema`. `start.ts` prints `This database has schema edits made in the admin that {schemaPath} doesn't include. The server uses them. Run powcket pull to bring them into your code.` when `behindLive` is true.
- [ ] **Step 4: Run** `pnpm vitest run packages && pnpm typecheck`. Expected: PASS.
- [ ] **Step 5: Commit** `fix(server): start on live schema edits after a plain restart`.

### Task 4: The schema lock and live saves

**Files:**
- Create: `packages/server/src/migrate/lock.ts`, `packages/server/src/schema-control.ts`, `packages/server/test/schema-api.test.ts`
- Modify:
  - `packages/server/src/migrate/apply.ts`, `packages/server/src/auth/permissions.ts`, `packages/server/src/auth/tables.ts`
  - `packages/server/src/errors.ts`
  - `packages/server/src/api/access.ts`, `packages/server/src/api/schema.ts`, `packages/server/src/api/app.ts`
  - `packages/server/src/server.ts`
  - `packages/server/test/access.ts`, `packages/server/test/permissions.test.ts`

**Interfaces:**
- Consumes: `startSchema`, `latestRevision`, `checkSchema` with a source (Task 3); `fillMissingIds` (Task 1).
- Produces, in `apply.ts`:
  - `ApplyOptions` gains `base?: string | null` (when given, throws `MigrationError("stale", …)` unless the newest revision's id equals it, or both are null).
  - `ApplyOptions` also gains `beforeExecute?: (plan: MigrationPlan) => void`, which may throw to stop. It is called inside the transaction after the plan is computed.
  - `MigrationError["reason"]` gains `"stale"`.
- Produces, in `migrate/lock.ts`:
  - `type LockState = { locked: boolean; changedBy: { name: string } | null; changedAt: string | null }`;
  - `readLock(db: Db, auth: Auth): Promise<LockState>`;
  - `setLock(db: Db, locked: boolean, userId: string): Promise<void>`.
  - The `_settings` table is created in `createAuthTables`.
- Produces, in `schema-control.ts`:
  ```ts
  export type PlanView = { changes: string[]; losses: Loss[]; blocked: Loss[]; warnings: string[] }
  export type SchemaState = { schema: SchemaDef; revision: string | null; mode: "dev" | "production"; file: string | null; lock: LockState | null }
  export type SaveInput = { schema: SchemaDef; base: string | null; allowDestructive: boolean; losses: Loss[] }
  export type SchemaControl = {
    mode: "dev" | "production"
    state(): Promise<SchemaState>
    check(schema: SchemaDef, base: string | null): Promise<PlanView>
    save(input: SaveInput, userId: string): Promise<PlanView>
    setLocked(locked: boolean, userId: string): Promise<LockState>
  }
  export function createSchemaControl(options: { db: Db; auth: Auth; current(): SchemaDef; switchTo(schema: SchemaDef): void; file?: SchemaFileLink }): SchemaControl
  ```
  `SchemaFileLink` is defined in this file and used by Task 5. This task implements only production, where `file` is absent.
- Routes, all needing `schema` (owners only):

  | Route | Body | Answer |
  |---|---|---|
  | `GET /api/schema/state` | | `SchemaState` |
  | `POST /api/schema/check` | `{ schema, base }` | `PlanView` |
  | `PUT /api/schema` | `SaveInput` | `PlanView` |
  | `POST /api/schema/lock`, `POST /api/schema/unlock` | | `LockState` |

- Errors:
  - `422 invalid` with parse issues for a schema that doesn't parse.
  - `409 stale` when `base` isn't current.
  - `409 locked` for a save while locked.
  - `409 losses_changed`, with `plan`, when the plan's losses exceed `input.losses`: a path not seen, or more entries than seen.
  - `409 destructive` and `409 blocked`, with `plan`.
  - In dev, lock and unlock answer `409 conflict` with "There is no lock in development. The schema file is the record."

- [ ] **Step 1: Write the failing tests.**
  - In `schema-api.test.ts`, on both databases, with an owner session from `test/access.ts`:
    - `"state starts locked in production"`.
    - `"unlock records who and when"`: `lock.changedBy.name` is the owner's name.
    - `"saving while locked answers locked and changes nothing"`.
    - `"check returns the plan without changing anything"`: for a field drop over 3 entries, `losses[0].entries === 3`, and the revision count is unchanged.
    - `"save applies as a live revision and the API serves the new field at once"`: `GET /api/schema` contains it, and `listRevisions().at(-1).source === "live"`.
    - `"save with an old base answers stale"`.
    - `"save fills in missing ids"`.
    - `"save refuses when losses grew since the summary"`: check, then add an entry, then save with the old losses. Expected `losses_changed`, and the content is intact.
    - `"destructive save needs allowDestructive"`.
    - `"invalid schema answers 422 with issues"`.
    - `"lock and unlock in dev answer conflict"` (a control with a stub `file`).
  - In `permissions.test.ts`, add the five routes with `schema` to the route table. Editors and every token scope get 403, and owners don't.
- [ ] **Step 2: Run** `pnpm vitest run packages/server/test/schema-api.test.ts packages/server/test/permissions.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.**
  - Permissions: add `"schema"` to `Permission` and to the owner role only, and `"PUT"` to `Method`.
  - Errors: add the error codes.
  - Control: `save` runs `fillMissingIds`, then `applySchema(…, { source: "live", base, allowDestructive, beforeExecute })`, where `beforeExecute` compares losses. It then calls `switchTo`. `check` uses `checkSchema(db, schema, "live")` and also checks `base`.
  - Wiring: `createApp` takes `schemaControl` in `AppOptions`. `startServer` creates one with `switchTo` replacing `current`. `test/access.ts`'s `openApp` creates one.
- [ ] **Step 4: Run** `pnpm vitest run packages && pnpm typecheck`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(server): lock the schema in production, and save live schema edits`.

### Task 5: Saving to the schema file in dev

**Files:**
- Modify: `packages/server/src/schema-control.ts`, `packages/server/src/server.ts` (`ServerOptions.schemaFile?: SchemaFileLink`), `packages/server/src/cli/dev.ts`
- Test: `packages/server/test/dev.test.ts`

**Interfaces:**
- Consumes: `SchemaControl` (Task 4), `saveSchemaFile`/`parseSchemaFile` (existing).
- Produces:
  ```ts
  export type SchemaFileLink = {
    path: string
    /** Runs `work` between the watcher's own applies, never during one. */
    exclusive<T>(work: () => Promise<T>): Promise<T>
    /** The file text the running schema came from. */
    appliedText(): string
    /** Tells the watcher the server wrote and applied this text, so it does nothing more. */
    wrote(text: string): void
  }
  ```
- Rules:
  - With `file`, `mode` is `"dev"`, `lock` is `null` and `file` is the path.
  - `save` runs inside `exclusive`. It answers `409 file_changed` ("The schema file changed on disk. Reload to see the latest version.") if the disk text differs from `appliedText()`. That also covers hand edits waiting for a destructive confirmation in the terminal.
  - Otherwise it applies with `source: "file"` first (honouring `base`, `allowDestructive` and the loss comparison), then writes the file with `saveSchemaFile`, then calls `wrote(newText)` and `switchTo`. If writing the file fails after applying, the error names the file and says the database already has the change. This is the plan's call: applying first means a refused change never touches the file.

- [ ] **Step 1: Write the failing tests** in `dev.test.ts`, which runs `dev()` with a temporary schema file as the existing tests do:
  - `"a builder save writes the schema file and is applied once"`: a `PUT /api/schema` with an owner session adds a field. The file contains it with an id. The output shows no second apply after the watcher's settle time.
  - `"a builder save refuses when the file changed on disk"`: write the file by hand, then save at once. Expected `409 file_changed`, and the file keeps the hand edit.
  - `"a builder save refuses while a hand edit waits for confirmation"`: a destructive hand edit with `io.confirm` pending, then save. Expected `409 file_changed`.
  - `"text outside defineSchema survives a builder save"`.
  - `"state in dev has no lock and names the file"`.
- [ ] **Step 2: Run** `pnpm vitest run packages/server/test/dev.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** the link in `dev.ts`:
  - `exclusive` chains on the existing `queue`.
  - Keep an `appliedText` variable, updated after a successful start or reload.
  - `wrote` sets both `text` and `appliedText`.
- [ ] **Step 4: Run** `pnpm vitest run packages && pnpm typecheck`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(server): save builder changes to the schema file in dev`.

### Task 6: Following other copies of the server

**Files:**
- Modify: `packages/server/src/server.ts`
- Test: `packages/server/test/follow.test.ts` (create)

**Interfaces:**
- Consumes: `latestRevision` (Task 3), `SchemaControl` (Task 4).
- Produces: `ServerOptions.followMs?: number`, default `3000`. Following is only on in production (no `schemaFile`). Tests pass `followMs: 50`.
- Rule: every `followMs`, read `latestRevision`. If its id differs from the id this copy serves, switch `current` to `appFor(revision.schema)`. Requests already running finish on the app they started with. Use an unref'd timer, clear it in `close()`, and let a failed check wait for the next tick, logging once until it succeeds again.

- [ ] **Step 1: Write the failing tests** in `follow.test.ts`. They use a SQLite file in a temp folder and a PGlite instance shared by two `startServer` calls, with the same `openDatabase` override the other multi-process tests use. If PGlite can't be shared between two servers in one process, that database is skipped with a comment.
  - `"another copy picks up a live edit within the follow interval"`: unlock and save a new field on server A. Server B's `GET /api/schema` has the field after ≤ 500 ms.
  - `"both copies show the same lock"`: unlock on A, then B's state shows `locked: false` at once (no wait).
  - `"a request that started before the switch still finishes"`: start a slow `find` on B, switch, and it resolves.
  - `"dev servers don't follow"`: a dev server (with a `schemaFile` link) keeps its schema when another server writes a live revision.
- [ ] **Step 2: Run** `pnpm vitest run packages/server/test/follow.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** the timer in `startServer`.
- [ ] **Step 4: Run** `pnpm vitest run packages && pnpm typecheck`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(server): follow schema edits made through other copies of the server`.

### Task 7: The builder's working copy

**Files:**
- Create: `apps/admin/src/builder/draft.ts`, `apps/admin/src/builder/names.ts`, `apps/admin/src/api/schema.ts`, `apps/admin/test/draft.test.ts`, `apps/admin/test/names.test.ts`

**Interfaces:**
- Consumes: `newId`, `parseSchema` and `Issue` from `@powcket/schema/validate`, plus `SchemaState`, `PlanView`, `SaveInput` and `LockState`. Copy these types into `api/schema.ts`; the admin never imports the server.
- Produces, in `api/schema.ts`:
  - `getSchemaState(): Promise<SchemaState>` and `schemaStateQuery` (key `["schema-state"]`, `staleTime: 0`);
  - `checkSchemaChange(schema, base): Promise<PlanView>`;
  - `saveSchemaChange(input: SaveInput): Promise<PlanView>`;
  - `lockSchema(): Promise<LockState>` and `unlockSchema(): Promise<LockState>`.
- Produces, in `names.ts`: `nameFromLabel(label: string): string`, which strips diacritics (NFKD), drops leading non-letters, camelCases words and cuts to 30 characters.
- Produces, in `draft.ts`. Every operation is pure, takes a `SchemaDef` and returns a new one.
  - `type Group = "collections" | "singletons" | "blocks"` and `type TypeRef = { group: Group; name: string }`.
  - Type operations:
    - `addType(schema, group, label): { schema; name: string }`, which gives a new id and `fields: {}`;
    - `renameType(schema, ref, name)`, which updates relation `to` and blocks `allow`;
    - `setTypeSettings(schema, ref, { label?, icon? })`;
    - `deleteType(schema, ref): { schema } | { refusedBy: string[] }`. Deleting a collection that relations point to is refused, with the fields as `"Author on News"` using labels. Deleting a block removes it from every `allow`.
  - Field operations:
    - `addField(schema, ref, type: Field["type"], label): { schema; name: string }`, with defaults: select gets `options: ["Option 1"]`, relation gets `to` = the first collection, blocks gets `allow` = all blocks;
    - `renameField(schema, ref, from, to)`, which keeps the field's position and updates slug `from` in the same type;
    - `updateField(schema, ref, name, field: Field)`;
    - `deleteField(schema, ref, name)`, which clears `from` on slugs that pointed to it;
    - `moveField(schema, ref, name, toIndex)`.
  - Checks:
    - `issuesOf(schema): Issue[]`, which is `parseSchema`'s issues, or `[]`;
    - `countChanges(base, current): number`. It counts types and fields (by id) that were added, removed or changed, plus one per type whose field order changed.

- [ ] **Step 1: Write the failing tests.**
  - `names.test.ts`: `"Published at"→"publishedAt"`, `"123 Price"→"price"`, `"Café menu"→"cafeMenu"`, `"ID"→"id"`, `"  "→""`, a 40-letter label cuts to 30.
  - `draft.test.ts`:
    - `"renaming a collection updates relations to it"`.
    - `"renaming a block updates allow lists"`.
    - `"renaming a field keeps its place and updates slug sources"`.
    - `"deleting a slug's source clears from"`.
    - `"deleting a block removes it from allow lists"`, where an emptied `allow` gives an issue from `issuesOf`.
    - `"deleting a referenced collection is refused with names"`: `refusedBy` equals `["Author on News"]`.
    - `"a reserved name shows an issue"`: field `id`, and `type` inside a block.
    - `"removing a select's last option shows an issue"`.
    - `"moveField reorders without changing settings"`.
    - `"new types and fields get ids that are unique in the schema"`.
    - `countChanges`: 0 for equal schemas, 1 for a label change, 1 for a reorder, 2 for two added fields, 1 for a deleted type with fields.
- [ ] **Step 2: Run** `pnpm vitest run apps/admin/test/draft.test.ts apps/admin/test/names.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** both files, keeping object key order (field order) in every operation.
- [ ] **Step 4: Run** `pnpm vitest run --project admin && pnpm typecheck`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(admin): keep a working copy of the schema for the builder`.

### Task 8: The builder layout, types and lock banner

**Files:**
- Create: `apps/admin/src/builder/BuilderPage.tsx`, `TypeList.tsx`, `TypeSettings.tsx`, `FieldList.tsx` (display and selection only), `LockBanner.tsx`, `apps/admin/test/builder.test.tsx`
- Modify: `apps/admin/src/routes/content-types.tsx`

**Interfaces:**
- Consumes: `draft.ts` and `api/schema.ts` (Task 7), and `EntityIcon`, `labelOf` and the UI components.
- Produces:
  - `contentTypesRoute`, with `validateSearch` giving `{ type?: string; field?: string }`. `type` looks like `collections.news`. A missing or unknown `type` selects the first type, with a `replace` navigation. The page is loaded with `lazyRouteComponent`.
  - `BuilderPage` holds `{ base: SchemaDef; revision: string | null; current: SchemaDef }` in a reducer. It passes `editable: boolean` down (`mode === "dev" || lock.locked === false`). When `editable` is false, the columns render inside a disabled `fieldset`.
- Layout and copy follow the mockup:
  - The types column has groups Collections, Singletons and Blocks, each row showing its icon, label and field count, and each group a "New" key. "New" asks for a label in a small dialog, then selects the new type.
  - `TypeSettings` has Label, Name in code (following the label until edited, with the rename note shown once the type exists in `base`) and Delete. Delete asks first, and shows `refusedBy` as the reason when refused.
  - Field rows show label, name, a short type summary ("Select, 4 options", "One Author", "Many Authors", "Slug from Title", "Blocks, 3 allowed") and a "Required" tag. Unsaved types and fields carry an "Unsaved" tag, so status isn't shown by colour alone.
  - `LockBanner`: in dev, "Changes are saved to {basename of file}". When locked, the locked banner with **Unlock editing**. When unlocked, the unlocked banner with **Lock**. Unlock asks with the confirmation copy.
- A leave guard (`useBlocker` with `enableBeforeUnload`) asks "Leave without saving? Your unsaved changes will be lost." when `countChanges > 0`.

- [ ] **Step 1: Write the failing tests** in `builder.test.tsx`, using the existing render helper with a mocked fetch:
  - `"editors are sent away from the builder"`.
  - `"selects the first type and puts it in the address"`.
  - `"shows field rows with type summaries and required tags"`.
  - `"locked production shows the banner and disables editing"`.
  - `"unlocking asks first, then enables editing"`.
  - `"dev shows the file name and no lock"`.
  - `"a new collection follows its label for the name until the name is edited"`.
  - `"deleting a referenced collection shows who uses it"`.
  - `"leaving with unsaved changes asks first"`.
- [ ] **Step 2: Run** `pnpm vitest run apps/admin/test/builder.test.tsx`. Expected: FAIL.
- [ ] **Step 3: Implement** the files.
- [ ] **Step 4: Run** `pnpm vitest run --project admin && pnpm typecheck`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(admin): show content types in the builder, with the production lock`.

### Task 9: Field settings, adding fields and reordering

**Files:**
- Create: `apps/admin/src/builder/FieldSettings.tsx`, `apps/admin/src/builder/AddFieldMenu.tsx`, `apps/admin/test/field-settings.test.tsx`
- Modify: `apps/admin/src/builder/FieldList.tsx`, `apps/admin/src/builder/BuilderPage.tsx`

**Interfaces:**
- Consumes: `addField`, `renameField`, `updateField`, `deleteField`, `moveField` and `issuesOf` (Task 7). Issue paths are matched to inputs by `${group}.${type}.fields.${name}`.
- Produces: the right column exactly as the spec's table:
  - **Text and Number:** Required, Unique.
  - **Slug:** From (a menu of the type's text fields, plus "None"), Required.
  - **Rich text, Boolean, Date, Media, JSON:** Required.
  - **Select:** an option list with add, rename, remove and keyboard reorder, plus Required.
  - **Relation:** To (a collection menu), One or many, Required.
  - **Blocks:** Allowed blocks (checkboxes), Required. Blocks is hidden in the add menu and type menu inside a block type.

  Every field also has Label, Name in code, a Type menu, and Delete field. A type change resets the type-specific options to the new type's defaults.
- `AddFieldMenu` lists each type with a one-line description:
  - Text: "Short text, like a title".
  - Rich text: "Formatted text with links and lists".
  - Number: "A number".
  - Boolean: "Yes or no".
  - Date: "A date, with an optional time".
  - Select: "One of a list of options".
  - Media: "An image or file".
  - Relation: "Links to entries in a collection".
  - JSON: "Structured data for developers".
  - Slug: "Part of a web address, made from a title".
  - Blocks: "A page built from blocks".

  Choosing one asks for the label inline, adds the field and selects it.
- Field rows reorder by dragging and with the keyboard, with the same `@dnd-kit` sensors, announcements and instructions as `BlocksInput` ("{label}: position 2 of 7").

- [ ] **Step 1: Write the failing tests** in `field-settings.test.tsx`:
  - `"each type shows exactly its options"`, a table-driven test over the 11 types.
  - `"slug From lists only text fields of the type"`.
  - `"blocks is not offered inside a block type"`.
  - `"renaming a field moves the address to the new name and shows the rename note for saved fields only"`.
  - `"select options can be added, renamed, removed and reordered with the keyboard"`.
  - `"issues show next to the input they belong to"`, such as a duplicate name.
  - `"a field moves with the keyboard and is announced"`.
  - `"changing type resets type options"`.
- [ ] **Step 2: Run** `pnpm vitest run apps/admin/test/field-settings.test.tsx`. Expected: FAIL.
- [ ] **Step 3: Implement** the files.
- [ ] **Step 4: Run** `pnpm vitest run --project admin && pnpm typecheck`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(admin): edit, add and reorder fields in the builder`.

### Task 10: The icon picker

**Files:**
- Create: `apps/admin/src/builder/IconPicker.tsx`, `apps/admin/test/icon-picker.test.tsx`
- Modify: `apps/admin/src/components/icons.ts`, `apps/admin/src/builder/TypeSettings.tsx`

**Interfaces:**
- Consumes: `loadIcon`'s lazy import, and `EntityIcon`'s kind defaults.
- Produces:
  - `loadIconNames(): Promise<string[]>` in `icons.ts`: the kebab-case names of every `…Icon` export, sorted, without the `…Icon` aliases' duplicates.
  - `IconPicker({ kind, value, onChange })`: a key showing the current icon that opens a dialog with a search field and a grid. The kind's default comes first, labelled "Default". Grid cells have `aria-label`s and are reached with the arrow keys. Search matches substrings of the name with hyphens as spaces. "No icons match "{query}"." shows when nothing matches. Choosing the default clears `icon`.
- The full icon set must still load only when the picker opens (check the build output: no `@phosphor-icons/react` root in the main chunk).

- [ ] **Step 1: Write the failing tests:**
  - `"opens with the default first"`.
  - `"search filters by name"`.
  - `"arrow keys move between icons and Enter chooses"`.
  - `"choosing the default clears the icon"`.
  - `"no match says so"`.
  - Mock `loadIconNames` with 20 names.
- [ ] **Step 2: Run** `pnpm vitest run apps/admin/test/icon-picker.test.tsx`. Expected: FAIL.
- [ ] **Step 3: Implement**, then run `pnpm build` and confirm the main chunk doesn't contain the full set: its size stays within 5 KB gzip of before.
- [ ] **Step 4: Run** `pnpm vitest run --project admin && pnpm typecheck`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(admin): choose icons for content types`.

### Task 11: Saving, the summary and the lock actions

**Files:**
- Create: `apps/admin/src/builder/SaveBar.tsx`, `apps/admin/src/builder/SaveDialog.tsx`, `apps/admin/test/save.test.tsx`
- Modify: `apps/admin/src/builder/BuilderPage.tsx`, `apps/admin/src/builder/LockBanner.tsx`

**Interfaces:**
- Consumes: `checkSchemaChange`, `saveSchemaChange`, `lockSchema`, `unlockSchema` and `schemaStateQuery` (Task 7); `countChanges` and `issuesOf` (Task 7); `refreshSchema` (milestone 4).
- Produces this behaviour:
  - **Save bar:** shows when `countChanges > 0`: "{n} unsaved change(s)", **Discard** (asks first) and **Save changes**. Save is disabled, with "Fix the problems marked above first", while `issuesOf` isn't empty.
  - **Dialog sections:** Save changes calls `checkSchemaChange(current, revision)`, then opens the dialog. Each section shows only when it has items:
    - "Changes", listing `plan.changes`.
    - "Content that will be lost": each loss as its path in words with "{n} entries".
    - "Content that has to be fixed first".
    - "Warnings".
  - **Confirming losses:** with losses, a "Delete this content" checkbox is needed. When the total entries exceed 10, a text box also needs the type's name (the first loss's owner name). With anything blocked, the confirm key is disabled and the dialog explains why.
  - **Confirm:** sends `saveSchemaChange({ schema: current, base: revision, allowDestructive: losses.length > 0, losses })`. On success it says "Saved", resets `base` and `revision` from a fresh state, calls `refreshSchema()`, and invalidates `schemaStateQuery`.
  - **Answers:**
    - `stale`: "Someone saved a change to the content types since you opened them. Reload to see it. Your unsaved changes will be lost.", with **Reload** only.
    - `file_changed`: the spec's copy, with **Reload**.
    - `locked`: closes the dialog, refreshes the state so the locked banner shows, and keeps the working copy, read-only, with "Unlock editing to save your changes."
    - `losses_changed`: replaces the summary with the answer's `plan` and asks again.
    - `invalid`: closes the dialog and shows the issues in place.
  - **Lock and unlock:** they call `lockSchema` and `unlockSchema`, then refresh the state. Locking with unsaved changes asks first: "Lock editing? Your unsaved changes will be lost."

- [ ] **Step 1: Write the failing tests** in `save.test.tsx`, with mocked API answers:
  - `"save shows the summary from the server"`.
  - `"losses need the tick box"`.
  - `"more than 10 entries also need the name typed"`.
  - `"blocked changes cannot be saved"`.
  - `"a stale answer offers reload and keeps nothing"` (Review Focus 3).
  - `"a locked answer shows the lock banner and keeps the changes visible"` (Review Focus 4).
  - `"losses_changed shows the new summary"`.
  - `"a successful save refreshes the schema and clears the bar"`.
  - `"discard asks, then resets to the saved schema"`.
- [ ] **Step 2: Run** `pnpm vitest run apps/admin/test/save.test.tsx`. Expected: FAIL.
- [ ] **Step 3: Implement** the files.
- [ ] **Step 4: Run** `pnpm vitest run --project admin && pnpm typecheck`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(admin): save builder changes after a summary`.

### Task 12: Settings layout, your account and the team

**Files:**
- Create: `apps/admin/src/routes/settings.tsx`, `apps/admin/src/api/settings.ts`, `apps/admin/src/settings/AccountSettings.tsx`, `apps/admin/src/settings/TeamSettings.tsx`, `apps/admin/test/settings.test.tsx`
- Modify: `apps/admin/src/router.ts`, `apps/admin/src/components/Shell.tsx`

**Interfaces:**
- Consumes the existing routes: `PATCH /api/auth/me` (`{ name? , password?, currentPassword? }`), `GET /api/users`, `PATCH /api/users/:id` (`{ role }`) and `DELETE /api/users/:id`.
- Produces:
  - In `api/settings.ts`: `updateAccount`, `listUsers`, `setRole`, `removeUser`, plus `listInvites`, `createInvite`, `removeInvite`, `listTokens`, `createToken` and `removeToken` for Task 13. The types `Invite`, `Token` and `Scope` mirror `packages/server/src/auth/auth.ts`.
  - Routes:
    - `settingsRoute` (`/settings`) renders a left list (Your account, then for owners Team, Invites, Tokens) and an `<Outlet />`. Its index redirects owners to `/settings/team` and editors to `/settings/account`.
    - Children are `accountRoute`, `teamRoute`, `invitesRoute` and `tokensRoute`. The last three use the same owner-only `beforeLoad` as the builder.
  - The sidebar gets a Settings item (gear icon) for everyone, below Content types.
- Behaviour:
  - **Your account:** saves the name, and changes the password (current, new, new again; a mismatch is shown before sending). It says "Saved" or "Password changed", and server issues appear under their inputs.
  - **Team:** a table of Name, Email, Role (a select) and Joined. Your own row shows "You" and has no role menu or Remove. Remove uses the spec's copy. The server's message (such as for the only owner) shows as an error.

- [ ] **Step 1: Write the failing tests** in `settings.test.tsx`:
  - `"editors see only their account"`.
  - `"owners land on the team"`.
  - `"changing a role saves it"`.
  - `"removing asks with the person's name"`.
  - `"your own row can't be changed"`.
  - `"password change checks the two new passwords match"`.
  - `"a wrong current password shows under that input"`.
- [ ] **Step 2: Run** `pnpm vitest run apps/admin/test/settings.test.tsx`. Expected: FAIL.
- [ ] **Step 3: Implement** the files.
- [ ] **Step 4: Run** `pnpm vitest run --project admin && pnpm typecheck`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(admin): add settings for your account and the team`.

### Task 13: Invites and tokens

**Files:**
- Create: `apps/admin/src/settings/InviteSettings.tsx`, `apps/admin/src/settings/TokenSettings.tsx`, `apps/admin/src/settings/ShowOnce.tsx`, `apps/admin/test/invites-tokens.test.tsx`
- Modify: `packages/server/src/api/auth.ts`, `packages/server/test/auth-api.test.ts`

**Interfaces:**
- Consumes: `api/settings.ts` (Task 12) and `joinLink` from `packages/server/src/cli/output.ts`.
- Produces:
  - `POST /api/invites` answers `{ invite, code, link }`. `link` is `joinLink(publicUrl ?? new URL(c.req.url).origin, code)`.
  - `ShowOnce({ label, value, note })` shows a read-only text box with **Copy** (`navigator.clipboard.writeText`, then "Copied"), plus the note, which ends in "It can't be shown again."
- Behaviour:
  - **Invites:**
    - **Invite someone** asks for the role, then shows `ShowOnce` with "Send this link to the person you're inviting. It works once and expires on {date}. It can't be shown again."
    - The list shows Role, Created and Expires, with **Revoke**. Revoke asks first.
    - The empty state says "No open invites."
  - **Tokens:**
    - **New token** asks for a name and a scope (radio buttons with the three scope lines), then shows `ShowOnce`.
    - The list shows Name, Scope, "…{ending}", Created and Last used ("Never" for null), with **Remove**. Remove asks first: "Remove {name}? Anything that uses it stops working."

- [ ] **Step 1: Write the failing tests.**
  - `auth-api.test.ts`:
    - `"an invite comes with a join link on the public address"`;
    - `"without a public address the link uses the request's"`.
  - `invites-tokens.test.tsx`:
    - `"inviting shows the link once with its expiry"`.
    - `"copy puts the link on the clipboard"`.
    - `"revoking asks first"`.
    - `"a new token shows its secret once"`.
    - `"scopes are described"`.
    - `"never-used tokens say Never"`.
    - `"removing a token warns that it stops working"`.
- [ ] **Step 2: Run** `pnpm vitest run packages/server/test/auth-api.test.ts apps/admin/test/invites-tokens.test.tsx`. Expected: FAIL.
- [ ] **Step 3: Implement** the files.
- [ ] **Step 4: Run** `pnpm vitest run && pnpm typecheck`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(admin): manage invites and tokens`.

### Task 14: End to end, accessibility and docs

**Files:**
- Create: `apps/admin/e2e/builder.spec.ts`, `apps/admin/e2e/production.spec.ts`, `apps/admin/e2e/settings.spec.ts`
- Modify: `apps/admin/e2e/global-setup.ts`, `apps/admin/e2e/support.ts`, `apps/admin/e2e/a11y.spec.ts`, `README.md`, `docs/measurements.md`

**Interfaces:**
- Consumes: everything above.
- Produces:
  - `global-setup.ts` copies `e2e/powcket.schema.ts` into its temp folder and runs `powcket dev` on the copy, so builder tests never change the committed file. The copy's path goes in `POWCKET_E2E_SCHEMA`.
  - `support.ts` gains `startProduction(): Promise<{ url: string; joinUrl: string; schema: string; database: string; stop(): Promise<void> }>`. It runs `powcket start` on port 4456 with its own copy and database, and reads the join link as global setup does.

- [ ] **Step 1: Write the specs.**
  - `builder.spec.ts` (dev):
    1. Add a "Summary" text field to the first collection by clicking, save and confirm. The schema file contains `summary:`, and the entry editor shows Summary.
    2. Rename it to "Abstract" and save. An entry's value typed before survives.
    3. Reorder two fields with the keyboard and save. The file's field order matches.
  - `production.spec.ts`:
    1. Join as owner and open the builder. It's locked.
    2. Unlock, add a field and save.
    3. Run `node packages/server/src/bin.ts pull --schema <copy> --database <db>`. The copy contains the field and a `pulledRevision`.
    4. Restart without pulling, on the old copy saved before step 3. The server starts, prints `Run powcket pull`, and the field is still there.
  - `settings.spec.ts`:
    1. Invite an editor, then join with the link in a new browser context.
    2. As owner, change their role to owner and back, then remove them. Their next request is sent to login.
    3. Create a read token, fetch `/api/content/<collection>` with it, then remove it. The fetch answers 401.
  - `a11y.spec.ts`: axe checks on the builder (locked and editable), the save dialog, and each settings screen, in light and dark. Screenshots go in `e2e/screenshots/` as `builder-{light,dark}.png` and `settings-team-{light,dark}.png`.
- [ ] **Step 2: Run** `pnpm --filter admin e2e`. Expected: every spec passes, including milestone 4's 10.
- [ ] **Step 3: Write the docs.**
  - README gains "Changing content types": the builder in dev, the production lock, `powcket pull`, restarting after live edits, and that several copies follow each other within a few seconds.
  - `docs/measurements.md` gains a milestone 5 section: main chunk and builder chunk sizes (gzip), and idle memory, measured the same way as milestone 4.
- [ ] **Step 4: Run** `pnpm build && pnpm check && pnpm --filter admin e2e`. Expected: all pass. Restore `apps/admin/e2e/screenshots/*` with `git checkout` if they changed only by pixels.
- [ ] **Step 5: Commit** `test(admin): cover the builder, the lock and settings end to end`.
