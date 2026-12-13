# Milestone 5: content type builder and settings

This builds on the v1 design (`2026-12-12-powcket-v1-design.md`) and the milestone 4 design (`2026-12-13-milestone-4-admin-content-design.md`), which both still hold. Milestones 1 to 4 are on `main`: schema, both databases, the REST API, the schema lifecycle (diff, migrations, revisions, `pull`, the deploy guard), accounts and tokens, and the admin for editing content.

## Intent

An owner who doesn't write code can add a field, a collection, a singleton or a block type by clicking, and developers get the change as code. In development the change is written to `powcket.schema.ts` and applied at once. In production the schema is locked. An owner can unlock it, make live edits, and developers bring them into the code with `powcket pull`. Owners also manage the team, invites and API tokens in the admin instead of the terminal.

**Why:** "content types defined by clicking" is one of the three strengths powcket is chosen for. Until now the admin can only edit content, and every structural change needs a developer.

## Goals

- The content type builder from the approved mockup (`docs/superpowers/mockups/2026-12-13-admin-editor-and-builder.html`, second screen): create, change and delete collections, singletons, block types and their fields. This includes every field type and option the schema supports, field order, and an icon picker.
- Changes are collected and saved together with a **Save changes** button. Before anything is written, a summary says what will change, what content would be lost, and what is blocked.
- In dev, saving writes the schema file and applies it. In production, saving needs the schema to be unlocked, and applies the change as a live edit.
- Owners can lock and unlock the schema in production. The lock is kept in the database.
- Settings screens: **Team**, **Invites** and **Tokens** for owners, and **Your account** for everyone.

## Non-goals

- Preview URLs (`previewUrl`). Milestone 7 adds live preview and its settings.
- Webhooks settings (milestone 7) and the media library (milestone 6).
- Editing the schema from a token or the SDK. Only owners in the admin can change the schema.
- Undo of saved schema changes. Saving is a deliberate step with a summary. Undoing means another change, and lost content can't come back.
- Nested blocks, translations, field validation rules beyond what the schema already has (`required`, `unique`, select options).

## Anti-goals (it has failed if)

- A click in the builder deletes content without the person seeing exactly what will be lost and confirming it.
- The builder overwrites an edit someone made to the schema file by hand.
- Production history fills with a revision per keystroke.
- A production server that was simply restarted after a live edit stays down (see "Restarting after live edits").
- An editor (not an owner) can reach the builder or the team, invite and token screens, or change the schema through the API.

## Approaches considered

| Approach | Trade-off | Result |
|---|---|---|
| Save each change at once, like content autosave | Feels immediate. But every rename keystroke becomes a migration, production gets one revision per change, and confirming lost content mid-typing is awkward | Rejected |
| Collect changes and save them with a button, after a summary | One file write or one live revision per save, and one clear place to confirm lost content. Changes wait until the person saves | **Picked by you** |
| A separate "draft schema" stored on the server, published later | Several owners could prepare changes together. It needs a new storage model and conflicts with the file being the source of truth | Rejected |

## The builder

**Where:** `/admin/content-types`, replacing the milestone 4 placeholder. It is only for owners; editors are sent to the content list. The address keeps the selected type and field (`/admin/content-types/collections/news?field=category`), so a link opens the same place.

**Layout** (as in the mockup): three columns.

1. **Types:** Collections, Singletons and Blocks, each with its icon, its name and its field count. Each group has a "New" key.
2. **Fields of the selected type:** a row per field with its label, name in code, type and its options in short ("Select, 4 options", "One Author", "Slug from Title"), and a Required tag. Rows can be reordered by dragging or with the keyboard (the same `@dnd-kit` pattern as the block editor). Order matters because the entry editor shows fields in schema order. **Add field** opens a menu of field types with a one-line description each. Above the list: the type's settings (label, name in code, icon, Delete).
3. **Settings of the selected field:** label, name in code, then the options for its type, then Required, then Delete field.

**Names and labels.** The mockup shows a label ("Published at") and a name in code (`publishedAt`). The schema gains an optional `label` on collections, singletons, blocks and fields. When it's missing, the admin shows the name humanized, as it does now. For a new field or type, the person types the label and the name in code is derived from it in camelCase (collections and blocks too) until they edit the name themselves, the same way a slug follows a title. Names must be valid identifiers and not reserved (the schema package's existing rules). Renaming keeps content, because ids stay the same, and the field says so: "Renaming keeps existing values. Code that uses the old name needs updating."

**Field options by type** (exactly what the schema supports):

| Type | Options |
|---|---|
| Text | Required, Unique |
| Slug | From (a text field of the same type), Required |
| Number | Required, Unique |
| Rich text, Boolean, Date, Media, JSON | Required |
| Select | Options (add, rename, remove, reorder), Required |
| Relation | To (a collection), One or many, Required |
| Blocks | Allowed blocks (at least one), Required. Not available inside a block type |

Changing a field's type is allowed from the field's settings. The summary on save says what happens to existing values (the v1 design's table of what is kept and lost).

**Icon picker:** a searchable grid of Phosphor icons that loads the full set only when it opens, with the kind's default first. The chosen name is saved as `icon`.

**Deleting:** a type or field is removed from the list at once, as an unsaved change. Deleting a block type also removes it from every `allow` list, and deleting a collection that relations point to is blocked in the browser with the names of those relations ("Change or delete Author on News first").

## Saving changes

- Every edit changes a working copy of the schema in the browser. A bar at the bottom shows "3 unsaved changes" with **Discard** and **Save changes**. Unsaved types and fields are marked in the lists. Leaving the builder with unsaved changes asks first.
- The working copy is checked in the browser with the schema package's own `parseSchema` as the person types, so mistakes (a duplicate name, a slug without a source, a select without options) show next to the field and Save stays disabled while any remain.
- **Save changes** first asks the server what the change would do (a dry run). The summary dialog lists:
  - **Changes:** in words, from the server's migration plan ("Add field Summary to News", "Rename Author to Writer on News").
  - **Content that will be lost:** each loss with its entry count, from the plan. If there is any, saving needs confirmation: the person ticks "Delete this content" and, when more than 10 entries are affected, types the type's name.
  - **Content that has to be fixed first:** blocked changes (such as making a field unique while values repeat). Save is disabled with the reason.
  - **Warnings:** such as turning on Required, which only warns.
- The dry run plans the change the way saving would: as a file change in dev, and as a live change in production (so earlier live edits don't make it refuse).
- Confirming sends the losses the person saw. If the plan at save time would lose more than that (someone added content in the meantime), nothing is written and a fresh summary is shown.
- In dev, if the file holds hand edits the server hasn't applied yet (for example a save that is waiting for a destructive confirmation in the terminal), the builder refuses to save and says to resolve that first.
- Confirming sends the schema with the revision it was based on. If the schema changed since (another owner saved, a file edit in dev, a deploy), nothing is written, and the builder says so and offers to reload, keeping nothing. This is my call: merging two people's schema edits in the browser isn't worth it for a step that happens rarely.
- After saving, the admin reloads the schema everywhere (`refreshSchema`), so the sidebar and editors pick it up. The content editors already handle fields disappearing mid-edit.
- New types and fields are sent without ids. The server fills them in, the same way `powcket dev` does for hand edits.

## Development and production

How the server knows which it is: `powcket dev` passes the schema file to the server. `powcket start` doesn't, and runs with the lock.

**Dev (`powcket dev`):** the builder is always editable. Saving writes the schema file through the existing writer (only the object inside `defineSchema` is rewritten). It refuses if the file on disk changed since the server last read it ("The schema file changed on disk. Reload to see the latest version."), then applies the change exactly as a hand edit would. The file watcher sees the server's own write and does nothing more. The top of the builder says "Changes are saved to powcket.schema.ts", as in the mockup.

**Production (`powcket start`):**

- **Locked** by default. The builder shows the schema read-only with the mockup's banner: "Locked in production. Content types match the deployed schema file. Unlock to edit them here, then run powcket pull to bring the changes into your code." and an **Unlock editing** key.
- **Unlock** asks for confirmation ("Edits made here apply to the live site at once. Developers need to run powcket pull before their next deploy."). The lock state is stored in the database, so it holds across restarts and every instance agrees. Unlocking and locking are recorded with who did it and when.
- **Unlocked:** the banner says "Unlocked by Aisyah. Changes apply to the live site when you save. Run powcket pull to bring them into your code." with a **Lock** key. Saving applies the change as a `live` revision, and the server switches to it at once. The deploy guard and `powcket pull` already handle live revisions.
- The lock is off by default in dev and on by default in production. There's no lock in dev, since the file is the record there.

**Restarting after live edits.** Today, if the newest revision is a live edit the file doesn't include, `powcket start` refuses to start until the file is pulled. That's right for a deploy that brings its own schema changes, but it also means a plain restart, or a crash, brings the CMS down after any live edit. The fix, which is my call:

- **Every deployed file is recorded.** Whenever the server starts with a file that differs from the newest `file` revision, it records a `file` revision, even if the database already matches it and nothing needs migrating. (Today nothing is recorded in that case, so a pull-and-deploy that adds nothing new would leave no trace.) Restarting with the same file records nothing.
- **A restart with the same file starts on the live schema.** If the file equals the newest `file` revision (nothing new was deployed) and live edits came after it, the server starts with the newest live schema and prints a reminder to run `powcket pull`.
- **A deploy with its own changes is guarded as now.** If the file differs from the newest `file` revision and doesn't include the newest live edit (`pulledRevision`), the server refuses to start and says to run `powcket pull`. This also covers rolling back to an older file while live edits exist.
- `powcket check` keeps failing in CI until live edits are pulled, so they can't be lost at deploy time.

**Several copies of the server on one database** (decided by you: they follow). Each server copy keeps the schema in memory. Every copy checks the database for a newer revision every few seconds (one small query) and switches to it, the same way the copy that saved switches at once. The lock state is read from the database, so every copy shows the same lock. While a copy hasn't switched yet, a save that uses a renamed or deleted field fails with a clear error, and the editor's existing handling (refresh the schema, retry, name dropped fields) takes over. Switching must not break requests already in progress. Tests run two servers on one database, on both SQLite and PGlite where possible. The interval is the builder's call, kept at a few seconds.

**Field order is part of the schema.** The entry editor shows fields in schema order, so reordering fields (and select options) in the builder is a real change: the summary lists it ("Reorder the fields of News"), it is saved to the file or recorded as a live revision, and `powcket pull` brings it into the file. Comparing schemas therefore notices order. When pulling, a live reorder wins if the file didn't reorder that type's fields; if both reordered the same type, `pull` stops and shows both, as it does for a field both sides changed. This is my call: a reorder that silently vanishes on the next restart would be worse than the extra work.

## Server changes

1. **Schema routes**, all needing a new `schema` permission that only owners have (tokens never have it):
   - `GET /api/schema` keeps returning the schema for everyone with `read`. For a session, it also returns the current revision id, whether this is dev or production, and the lock state with who changed it and when. The exact shape is the builder's call, but existing SDK and `powcket types` callers must keep working.
   - `POST /api/schema/check` takes a schema and the revision it's based on, and returns the migration plan without changing anything: changes, losses with counts, blocked changes and warnings.
   - `PUT /api/schema` takes the same plus `allowDestructive`, and applies it. In dev it writes the file first, and in production it needs the lock to be off. It answers `409` with a clear code when the base revision isn't current, when the file changed on disk, or when the schema is locked, and `422` with the parse issues when the schema isn't valid.
   - `POST /api/schema/lock` and `POST /api/schema/unlock`, production only.
2. **Lock storage:** a small settings table (or a row in an existing one) holding the lock state, who changed it and when. It is created like the other system tables.
3. **Restarting after live edits,** as described above, with tests on both databases.
4. **`label`** on collections, singletons, blocks and fields in `@powcket/schema`: parsing, diffing (a label change is a change, never destructive), `pull` merging, and SDK types unaffected.
5. **Following other copies:** each server checks for a newer revision every few seconds and switches to it (see "Several copies of the server on one database").
6. **Order in comparisons:** schema comparison, the diff and `pull` merging notice field and select option order.
7. **Filling in ids** for schemas sent to `PUT /api/schema`, sharing the code `powcket dev` uses.
8. **Permission tests** for every new route, every role and every token scope, as the v1 design requires.

## Settings

**Where:** `/admin/settings`, with a short list on the left: Your account, then (for owners) Team, Invites and Tokens. The sidebar's "Settings" item opens Your account for editors and Team for owners. Webhooks join this list in milestone 7.

**Your account** (everyone): name, and change password (current password, new password twice). The server already rate-limits password changes.

**Team** (owners): a table of name, email, role and when they joined. The role is a menu (Owner or Editor). **Remove** asks first ("Remove Nur Aina? They can no longer log in. Their saved work stays."). The server already refuses to remove or demote the only owner, and the admin shows its message. Owners can't remove themselves or change their own role here, so nobody locks themselves out by accident. Another owner has to do it.

**Invites** (owners): **Invite someone** asks for the role, then shows the join link once with a Copy key: "Send this link to the person you're inviting. It works once and expires on 20 Dec. It can't be shown again." The list shows each open invite's role, when it was made and when it expires, with **Revoke**. The link uses the public URL when there is one, otherwise the address the admin is open at.

**Tokens** (owners): **New token** asks for a name and a scope, each with a plain description:
- **Read:** published content, for a website.
- **Drafts:** also unpublished drafts, for previews and `powcket pull`.
- **Write:** also create, change and delete content, for scripts and imports.

The token is shown once with a Copy key and the same "can't be shown again" note. The list shows the name, scope, the last characters, when it was made and when it was last used, with **Remove**. Removing asks first and warns that anything using it stops working.

## Design

The Field kit look and components from milestone 4, and the approved builder mockup. The settings screens have no mockup. They use the same components (tables like the entry list, forms like login, dialogs like the editor's), and screenshots in light and dark are kept as references with the other screens. Everything meets the milestone 4 rules: tokens only, WCAG AA, full keyboard use, status never shown by colour alone.

## Testing

- **Unit and component tests** (Vitest, jsdom): the working copy and its checks, label-to-name following, field options for each type, reordering fields with the keyboard, the summary dialog for changes, losses, blocked and warnings, the stale-revision answer, the lock banner states, and every settings form.
- **Server tests** on SQLite and PGlite: check and apply routes, the stale revision, the file changed on disk, writing the file in dev without the watcher applying it twice, lock and unlock, live revisions, restarting after live edits (starts when the file is unchanged, refuses when it has its own changes), `label` in diff and merge, and permissions for every route.
- **End to end (Playwright):** in dev, add a field by clicking, check the schema file contains it and the entry editor shows it, then rename it and check content survives. In production mode, unlock, add a field, check `powcket pull` brings it into the file, then restart the server and check it comes back. Invite someone, join with the link in a second browser, change their role and remove them. Create a token, read content with it, remove it, and check it no longer works. Axe checks on the builder, the summary dialog and each settings screen in both themes, with screenshots kept as references.

## Left to the builder

- The exact JSON shapes of the new routes, as long as existing callers keep working.
- How the dev server is told about the schema file, and how the watcher recognises the server's own writes.
- The settings table's layout.
- How the working copy tracks "unsaved changes" and how they're counted.
- Wording of each change in the summary, from the migration plan's existing descriptions.
