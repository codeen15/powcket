# Milestone 4: admin, content

This builds on the v1 design (`2026-12-12-powcket-v1-design.md`), which still holds. It covers what that design leaves open for this milestone. Milestones 1 to 3 are on `main`: schema, both databases, the REST API, the schema lifecycle, and accounts with sessions and tokens.

## Intent

powcket's pitch is that you click to define content and your code has the types right away. This milestone builds the clicking half for **editors**: people who write and publish content and never touch code. When it's done, someone can log in, find an entry, edit it (including a page built from blocks), and publish it without a terminal.

**Done when:** in a browser, with `powcket dev` running, a new owner joins with the setup code, creates a News entry, builds a page from blocks, reorders them with the keyboard, and publishes both. A second person editing the same entry at the same time is warned instead of overwriting.

## Decided by you

- **Look:** direction A, "Field kit". Cobalt accent, Archivo, compact density. The approved mockups are `docs/superpowers/mockups/2026-12-13-admin-list-directions.html` (direction A only) and `docs/superpowers/mockups/2026-12-13-admin-editor-and-builder.html`. They are the visual reference. Their token values are the starting point for `tokens.css`.
- **Two people editing one entry:** warn the second person. Every save says which version it was based on. If someone else saved since, nothing is written, and the editor offers to reload or overwrite.
- **Who saved:** the server records who last saved each entry, so the conflict banner and the list can name them.
- **Settings screens** for the team, invites and tokens are built in milestone 5, with the content type builder and the schema lock.
- **Approach:** a separate React app in `apps/admin`, built into static files that ship inside the `powcket` package and are served at `/admin` by the same server (see Approaches).

## Goals

- Login, joining with a setup code or invite link, and logout.
- A sidebar with every collection and singleton, using its schema `icon`, plus "Media" (marked as coming soon), "Content types" (only for owners, a placeholder until milestone 5) and the account menu.
- An entry list for each collection: search, filters, status, sorting, paging and bulk actions.
- An entry editor for collections and singletons: an input for every field type, rich text, the block editor, autosave, publish and unpublish, and delete.
- Light and dark themes, full keyboard use, and WCAG AA.
- The server changes the admin needs: version checks on save, a published version on draft entries, and serving the admin.

## Non-goals (later milestones)

- The content type builder and the schema lock and unlock (milestone 5). The mockup shows them only to approve the look.
- Media upload and the media library (milestone 6). A media field shows its current value's id, or "No file yet", with a note that the library comes later.
- The live preview pane and webhooks (milestone 7). The editor has no Preview button yet.
- Settings screens for the team, invites, tokens and webhooks. The `powcket invite` and `powcket token` commands cover them for now. They are built in milestone 5.

## Anti-goals: it has failed if

- An autosave can silently overwrite someone else's save.
- The admin makes a request to any other site (fonts, icons and scripts are all bundled).
- Reordering blocks or using any other control needs a mouse.
- Installing `powcket` needs a build step, or adds native dependencies.
- An editor reaches anything an editor's role forbids (for example, the API token list), even if the server would refuse it anyway.

## Approaches

| Approach | Trade-off | Result |
|---|---|---|
| Separate Vite app, built into the `powcket` package and served at `/admin` by the same server | Same address as the API, so the HttpOnly session cookie and the origin check work unchanged. Needs a build before packing. | **Picked** |
| Admin served from its own address | Independent deploys, but needs cross-site cookies or tokens in the browser, which the security design rules out | Rejected |
| Server-rendered admin (Hono JSX) | No build, but rich text, drag and drop and the block editor need a client app anyway | Rejected |

## Design

### App and packaging

- `apps/admin` is a private package, licensed AGPL-3.0. It uses the stack from the v1 design: React, Vite, TanStack Router and Query, Tailwind, shadcn/ui (copied into `src/components/ui` and restyled), `@phosphor-icons/react` with individual imports, and Tiptap.
- `vite build` writes to `packages/server/admin/`. That folder is not committed. It is listed in the server package's `files` and built by its `prepack` script, so the published package contains it, and installing needs no build.
- **Serving:** the server answers `/admin` and everything under it. Real files under `admin/` are served as they are, with hashed assets cached for a year. Any other path under `/admin` returns `index.html` with `no-store`, so the router handles it. `/` redirects to `/admin`. If `admin/` is missing (a source checkout that was never built), `/admin` says to run `pnpm --filter admin build`.
- **Headers on admin pages:** a Content-Security-Policy that only allows the same origin (`default-src 'self'`; `img-src 'self' data:`; `style-src 'self' 'unsafe-inline'` only if Tiptap needs it), `X-Frame-Options: DENY` and `Referrer-Policy: same-origin`.
- **Development:** `pnpm --filter admin dev` runs Vite with hot reload and proxies `/api` to a running `powcket dev` (port from an env variable, defaulting to `powcket dev`'s port). Vite serves on `/admin/` too, so links match production.
- The admin reads `/api/schema` to know the collections, singletons, fields and blocks. In dev the schema can change while the admin is open. The admin refetches it when the window regains focus and when the server answers that a field doesn't exist.

### API client

The admin uses a small fetch client of its own in `src/api/`, not `@powcket/sdk`, because the schema is only known at run time. It:
- sends JSON with the session cookie (same origin, so nothing to configure);
- turns `{ error: { code, message, issues } }` into a typed error that the UI uses for messages and field issues;
- sends anyone to the login screen on `unauthorized`, keeping the address to come back to.

### Screens

**Login** (`/admin/login`): email and password, with a plain message for a wrong password or rate limiting (the server's message, which says how long to wait). If `GET /api/auth` says `needsSetup`, the screen explains how to find the setup code in the terminal and links to Join.

**Join links:** the startup message of `powcket dev` and `powcket start` prints the setup code as a link, `<address>/admin/join?code=…`, as well as the bare code. `powcket invite` prints a link when it knows the address (a `--url` option, or the public URL setting) and the bare code otherwise. This is a small CLI change, and my call, so "invite link" works before there is a settings screen.

**Join** (`/admin/join?code=…`): name, email, password and the code (filled in from the link). It handles both setup codes and invites, since the server treats them alike. After joining, the person is logged in and lands on the first collection.

**Shell:** the sidebar from the mockup. Collections and singletons appear in schema order, each with its icon. An unknown icon name falls back to the kind's default. The account menu has the theme choice (system, light or dark) and log out. "Media" is shown as coming soon and does nothing. "Content types" appears for owners and leads to a short page saying the builder arrives in a later update.

**Entry list** (`/admin/c/:collection`):
- **Columns:** a checkbox, the title, one column for each select field (up to two), status, and when it was last updated. The title is the collection's first `text` field, preferring a required one. If there isn't one, it's the first `slug` field, and then the entry id.
- **Search** matches the title field with `contains`. It waits 250 ms after typing stops.
- **Filters:** one menu for each select field, plus Status (any, draft, published, changed since publish).
- **Sorting:** by updated time, newest first, by default. Clicking the title or updated header sorts by it.
- **Who saved:** the Updated column shows the time, with the name of whoever saved last beneath it in muted text.
- **Paging:** 25 per page, with the total from the count route.
- **Status:** "Draft" means never published or unpublished. "Published" means the draft and published versions match. "Changed" means published, with newer draft edits. Each status has a dot and a text label, as in the mockup.
- **Bulk actions:** selecting entries shows Publish, Unpublish and Delete. Delete asks for confirmation and names the count. Each entry is sent as its own request. Publish carries the version the list loaded, so an entry someone changed since then fails as "changed by someone else, open it to check". Failures are listed by title, and successes are kept.
- **Empty states:** a collection with no entries invites creating the first one. A search with no matches says so and offers to clear filters.
- The list's address keeps the search, filters, sort and page, so back and forward work and lists can be linked.

**Entry editor** (`/admin/c/:collection/:id`, `/admin/c/:collection/new`, `/admin/s/:singleton`):
- The layout follows the mockup: the form on the left and a details panel on the right (status in words, Publish changes or Publish, Unpublish, dates, version, Delete). The top bar shows the breadcrumb, the status and the save state.
- **New entries:** "New entry" opens an empty editor. Nothing is created until the first change, which sends `POST`. The address then becomes the new id, without adding a history entry.
- **Autosave:** each change schedules a save 800 ms later, and further changes push it back. Only one save is in flight at a time. Changes made during a save go in the next one. Each save sends the changed fields with the version it was based on. The save state reads "Saving…", "Saved" or "Not saved". "Not saved" opens the error, and a Retry button is next to it. Leaving the page, or closing the tab, sends any pending save first. The browser's "leave site?" prompt appears only if that fails.
- **Version conflict:** if the server answers `stale` (below), the editor stops autosaving and shows a banner: "Aisyah saved this entry while you were editing. Reload to see their version, or overwrite it with yours." The name comes from the `stale` answer. When the save came from an API token, the banner names the token ("The token Website build saved…"), and when the person or token has since been removed, it says "Someone". Reload discards local changes after a confirmation. Overwrite saves again based on the current version, sending only the fields this person changed since their last successful save. Edits the other person made to other fields are kept. Fields both people changed take this person's value. The editor then loads the result, so they see what was kept. This is my call: it loses only what the person chose to overwrite. To support this, autosave tracks which fields changed since the last successful save.
- **Publish:** publishing sends any pending save first, then `publish` with the version the editor last saved or loaded. If someone else saved in between, the server answers `stale` and the conflict banner appears, so nobody publishes edits they haven't seen. This extends your conflict decision to publishing, and it's my call. If required fields are empty, the server's issues show next to each field, with a summary at the top that scrolls to the first one. "Publish changes" is the label when the entry is already published.
- **Delete:** confirmation names the entry. Afterwards the editor returns to the list.
- **Singletons** use the same editor without a list or Delete. They never use `POST`. A singleton's draft row is created by its first `PATCH`, and reading it before then returns nothing. The editor treats that as an empty form at version 0, and the version check accepts 0 when no draft row exists yet.

### Field inputs

Each field type has one input component in `src/fields/`, registered by type. All of them share a label, "Required" when it applies, and the server's issues for that field. The schema has no labels or help text, so the label is the field name in words (`publishedAt` becomes "Published at"). This is my call.

| Type | Input |
|---|---|
| text | A text area one line high that grows with its content, since the schema doesn't say which text fields are long. Enter adds a line. |
| slug | One line with a `/` prefix. If it has `from`, it follows that field (lowercased, spaces to dashes, other characters removed) until the person edits it. Afterwards a link icon offers to follow again. A published entry (`publishedVersion` isn't `null`) stops following, so a live address never changes by accident. The server doesn't record whether an unpublished entry was published before, so this is my reading of the rule. **Clashing slugs:** slugs are unique and the server only adds `-2` on create. If a save fails because a slug that follows its source is taken, the admin retries the same save with `-2`, `-3` and so on, up to `-20`, then shows the error on the slug field. A slug the person typed is never changed for them. |
| richtext | Tiptap with bold, italic, link, H2, H3, bullet list, numbered list and quote. It stores the Tiptap document as JSON, matching the schema's `{ type: "doc" }` check. Pasted content keeps only these marks and nodes. |
| number | A number input. Empty stores `null`. |
| boolean | A switch with its label. |
| date | A date and time input in the browser's timezone, with the timezone named next to it. Choosing only a date fills in 00:00 local time. The value is sent as an ISO string. The server stores every date as a UTC timestamp and the schema can't say "date only", so always showing the time is the only way nobody sees the wrong day or loses a time. This is my call. A date-only option would be a schema change for a later milestone. |
| select | A menu of the options. Empty is allowed unless required. |
| relation (one) | A button showing the linked entry's title. It opens a searchable picker listing the target collection's entries (drafts included), using the title rule above. A linked entry that was deleted shows as "Missing entry" with a remove button. |
| relation (many) | The same picker with several choices, shown as a reorderable list (the order is saved). |
| media | A read-only display: the file id if set, or "No file yet. The media library arrives in a later update." |
| json | A monospace text area. It checks the JSON as you type and only saves valid JSON, showing where the error is. |
| blocks | The block editor (below). |

### Block editor

- Each item is a card, as in the mockup: drag handle, fold toggle, block icon, block name, a one-line summary when folded (its first text field), Duplicate and a menu with Move up, Move down and Remove.
- **Add block** opens a searchable menu of the field's `allow` list. The new block goes at the end, or below a block if added from that block's menu ("Add block below"). New blocks open unfolded, with focus on their first field.
- **Reordering** uses `@dnd-kit` with its keyboard sensor. Focusing the handle and pressing Space picks a block up. Arrow keys move it, Space drops it, and Esc cancels. A live region announces "Moved Rich text to position 2 of 4". The menu's Move up and Move down work too.
- **Remove** takes effect at once and shows an Undo for 8 seconds, since autosave would otherwise lose the block for good.
- Fields inside a block use the same field inputs. Blocks can't contain blocks, matching the schema.
- Items are sent the way the API already accepts them: `{ type, id, ...fields }`. The admin creates the id for a new block (`crypto.randomUUID()`) and keeps it across edits and reorders, so items keep their identity in the list.
- A block type the admin doesn't recognise (the schema changed and the item is stale) shows a card saying so, with its raw values readable and only Remove available.

### Server changes

1. **Version check on save and publish.** `PATCH /api/content/:name/:id` and `PATCH /api/singletons/:name` accept an optional `version` alongside the values (exact field name is the builder's call, but it must not collide with schema field names). If it's given and doesn't equal the draft's current version, nothing is written, and the answer is `409` with the code `stale`, a message and the current version. Without `version`, saving works as today, so the SDK and existing callers are unchanged. The check and the write happen in one transaction. `POST …/publish` on collections and singletons accepts the same optional `version` in its body and checks it the same way. Unpublish and delete don't check versions.
2. **Published version on drafts.** Draft entries in API answers include `publishedVersion`: the version of the published row, or `null` if it isn't published. The list and editor derive the status from this and `version`. Published reads don't include it.
3. **Status filter.** The list needs to filter by status on the server. The builder chooses how: a filter on `publishedVersion` through the existing `where` support, or a dedicated query option. Paging and counts must agree with the filter.
4. **Serving the admin**, as described under App and packaging.
5. **Join links** in the startup message and `powcket invite`, as described under Screens.
6. **Who saved.** Content tables get a nullable system column recording who last changed the draft: a user id or a token id, set by create, update, publish and unpublish. Draft entries in API answers include `updatedBy: { kind: "user" | "token", name } | null`, with the name looked up when answering. A removed user or token gives `null`. Published reads don't include it. The `stale` answer includes the same `updatedBy`. Saves made with `powcket` commands that work on the database directly record `null`.
7. **Upgrading existing databases.** Nothing yet adds system columns to tables that already exist. On boot, before the schema diff, the server checks every content table that powcket's revisions say it created, and adds the missing column. This runs inside the same migration lock and transaction as schema changes. It never touches tables powcket has no record of creating. The plan should make this a small, reusable step, since later milestones will add system columns too. A test opens a database made by the milestone 3 code and checks it upgrades, on both databases.

Each change gets tests on both databases. Permission tests cover the new behaviour for every role and token scope, as the v1 design requires.

### Design system

- `apps/admin/src/styles/tokens.css` holds colour, spacing, radius, type and motion as CSS variables, in light and dark sets. It starts from the Field kit values in the mockup. Tailwind's theme maps to these variables, and components never use raw values.
- **The theme** follows the system setting by default. The choice in the account menu is kept in `localStorage`. It is applied before the first paint, so the page never flashes the wrong theme.
- **Keys:** buttons have the solid bottom edge from the mockup, and move down 2px when pressed. Pressing doesn't animate when reduced motion is requested.
- **Fonts:** Archivo (variable) and JetBrains Mono are bundled with `@fontsource-variable` packages, both under the OFL. JetBrains Mono is used only for code and JSON.
- **Contrast:** every text and control colour pair in both themes meets WCAG AA. The mockup values are checked and adjusted where they fail.
- **powcket components** for this milestone: field row, block card, publish status, and save state.

### Testing

- **Unit and component tests** with Vitest and Testing Library in jsdom: field inputs, slug following, autosave timing and conflict handling with a fake client, block editor actions including keyboard reordering, and status derivation.
- **Server tests:** version checks, `publishedVersion`, the status filter and admin serving (file, fallback, headers, missing build), on SQLite and PGlite.
- **End to end with Playwright,** against a real `powcket dev` with a test schema: join with a setup code, create and publish a News entry, build a page from blocks, reorder them using only the keyboard, and run two browser contexts on one entry to see the conflict banner. The keyboard-only run of creating and publishing an entry follows the v1 design's verification list.
- **Accessibility and screenshots:** axe checks on login, list and editor in both themes, and screenshots of those screens in light and dark, kept as references.
- **Size:** CI records the built admin's size in `docs/measurements.md` next to the existing numbers, as a starting budget.

## Left to the builder

- Folder layout inside `apps/admin` beyond `src/api`, `src/fields`, `src/components/ui` and `src/styles`.
- The exact property name for the expected version, and how the status filter is expressed.
- Component library details, as long as they follow the mockup and the token rule.
- The Playwright setup (where the test schema lives, how the server is started).

