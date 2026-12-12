# Milestone 2: Schema Lifecycle Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Changing `powcket.schema.ts` safely updates an existing database, in development and on deploy, without silently losing content or live schema edits.

**Architecture:** `@powcket/schema` gains pure functions that compare and merge schemas by id. The server turns a comparison into a migration plan, checks it against the stored content, and applies it in one transaction while recording a revision. A `powcket` command line reads and writes the schema file and drives all of this.

**Tech Stack:** As milestone 1. No new dependencies: `node:util` `parseArgs`, `node:readline/promises` and `node:fs` `watch`.

**Spec:** `docs/superpowers/specs/2026-12-12-powcket-v1-design.md`

## Global Constraints

- All constraints from the milestone 1 plan still apply: Node `>=24`, no native dependencies, license boundaries, `.ts` sources under type stripping, loopback only.
- Server tests that touch a database run through `describeEachDb`.
- A migration either applies completely or changes nothing.
- Nothing that loses content happens without explicit confirmation.
- Schema comparison uses ids. Names are never used to guess that something was renamed.
- The admin isn't part of this milestone, so live edits are tested by calling `applySchema` with source `live`.

## Decisions this plan adds to the spec

- **The schema file is read, not run.** powcket parses the object inside `defineSchema({ ... })` itself. This enforces "a plain literal", works before packages are installed, and means checking a file never executes code. Only that object is ever rewritten, so imports, exports and comments outside it survive.
- **A pulled file carries a marker:** `pulledRevision: "r_..."` at the top level of the schema. The deploy guard compares it with the newest live edit in the database. It stays in the file, so deploying an old branch that never pulled is also stopped.
- **`pull` reads the database directly** (`--database` or `DATABASE_URL`). Pulling by server address needs an owner token, so it arrives with milestone 3.
- **Unlocking production is milestone 5.** This milestone builds what it needs: recording live edits, the guard and `pull`.
- **Turning `required` on only warns.** Published entries without a value keep returning `null` until they are filled in and republished. Blocking would make it impossible to add a required field to existing content.

## What counts as losing content

A change needs confirmation only if it would affect stored content. Dropping an unused field doesn't.

| Change | Kept | Lost |
|---|---|---|
| Drop a collection, singleton or field | | Its entries or values |
| Drop a block type or block field | | Block items or values using it |
| Block removed from `allow` | | Items of that type in that field |
| `slug`, `select` or `date` to `text`; `richtext` to `json` | Everything | |
| `text` or `select` to `slug`; `text` or `slug` to `select`; removing a select option | Values valid under the new field | The rest |
| Relation from one to many | Everything | |
| Relation from many to one | The first link | Other links |
| Relation pointing to another collection, or any other type change | | All values |

Changes that can't be applied until content is fixed are **blocked**, even with confirmation: making a field unique when values repeat or exceed 500 characters. The message names the field and how many entries are affected.

## Review Focus

1. Swapping two field names in one edit: each value follows its field's id. Tested in Task 4.
2. A half-typed schema file saved while `powcket dev` runs: the server keeps its last working schema and says what's wrong. Tested in Task 8.
3. `check` or `pull` with a mistyped SQLite path: reports it, and doesn't create an empty database. Tested in Task 7.
4. A migration that fails partway: the database is unchanged and the running server keeps working. Tested in Tasks 4 and 5.
5. A file with comments, single quotes, or code outside the schema: survives a rewrite, apart from comments inside the schema. Tested in Task 2.

## File Structure

```
packages/schema/src/
  diff.ts             diffSchemas, describeChange
  convert.ts          convertValue
  merge.ts            mergeSchemas, sameSchema
  define.ts, parse.ts pulledRevision, reserved names      (modify)
packages/server/src/
  schema-file/read.ts     readSchemaSource
  schema-file/write.ts    formatSchema, replaceSchema, fillMissingIds, STARTER_FILE
  schema-file/file.ts     loadSchemaFile, saveSchemaFile
  migrate/revisions.ts    revisions table
  migrate/plan.ts         planMigration
  migrate/execute.ts      runs a plan's table changes
  migrate/content.ts      scans and converts stored content
  migrate/apply.ts        applySchema, checkSchema, MigrationError
  migrate/pull.ts         pullSchema
  db/tables.ts            split createTables into reusable steps   (modify)
  server.ts               use applySchema, add reload              (modify)
  content/{store,links}.ts  references already in the draft        (modify)
  cli.ts                  entry point and argument parsing
  cli/{dev,start,check,apply,pull,output}.ts
```

---

### Task 1: Two leftovers from milestone 1

**Files:** Modify `packages/schema/src/parse.ts`, `packages/server/src/content/{links,store}.ts`. Test: `packages/schema/test/parse.test.ts`, `packages/server/test/store.test.ts`.

**Interfaces (produces):** `findMissingTargets(db, schema, entity, data, known: ReadonlySet<string>)`, where `known` holds `"<collection>/<id>"` references already in the draft.

- [ ] **Step 1: Write the failing tests**

```ts
// parse.test.ts: field names Postgres keeps for itself
test.each(["xmin", "xmax", "cmin", "cmax", "ctid", "tableoid"])("reserves %s")   // path collections.posts.fields.<name>
// store.test.ts, on every database
test("a deleted target doesn't block other edits")
  // page body: hero + quote by Ann; delete Ann; update body with a new heading and the same quote -> saved
  // the same for a relation field and a many-relation sent back unchanged
test("a deleted target can't be added to another entry")   // still invalid, path "author"
```

- [ ] **Step 2: Run** `pnpm vitest run parse store`. Expected: the reserved-name tests and the first store test FAIL. The second store test passes already and guards against overcorrecting.
- [ ] **Step 3: Implement.** In `updateDraft`, collect `known` from the current draft across all fields and blocks. `create` passes an empty set. Reserve the names for entity fields and block fields alike.
- [ ] **Step 4: Run** `pnpm check`. Expected: PASS.
- [ ] **Step 5: Commit** `fix: allow edits beside deleted targets and reserve Postgres names`

---

### Task 2: Reading and writing the schema file

**Files:** Create `packages/server/src/schema-file/{read,write,file}.ts`. Modify `packages/schema/src/{define,parse}.ts`. Test: `packages/server/test/schema-file.test.ts`.

**Interfaces (produces):**
```ts
// define.ts: SchemaDef gains `pulledRevision?: string`, checked by parseSchema against /^r_[a-z0-9]{4,32}$/
class SchemaFileError extends Error {}                       // message includes the path, and line:column for syntax
function readSchemaSource(text: string): { schema: unknown; start: number; end: number }  // span of the object literal
function formatSchema(schema: SchemaDef): string             // the object literal, indented for `defineSchema(`
function replaceSchema(text: string, schema: SchemaDef): string
function fillMissingIds(schema: SchemaDef): { schema: SchemaDef; added: string[] }        // added paths
type SchemaFile = { path: string; text: string; schema: SchemaDef; missingIds: string[] }
function loadSchemaFile(path: string): Promise<SchemaFile>   // ids filled in memory; throws SchemaFileError or SchemaError
function saveSchemaFile(file: SchemaFile, schema: SchemaDef): Promise<SchemaFile>
const STARTER_FILE: string                                   // valid file with `collections: {}`
```

**Rules:**
- Accepted inside the literal: objects, arrays, single, double and backtick strings without `${}`, `true`, `false`, numbers, `null`, quoted keys, comments, trailing commas. Anything else is an error such as `powcket.schema.ts:12:9: only plain values are allowed here`.
- `defineSchema(` is found outside comments and strings. None, or more than one call, is an error.
- Duplicate keys in one object are an error, because JavaScript would silently drop the first. So is `__proto__`.
- Output matches the spec's example: two-space indent, double quotes, keys unquoted when possible, `id` first, then the given order. An object without nested objects goes on one line when it fits in 100 columns.
- New ids are the prefix plus 6 random characters from `a-z0-9`, unique in their scope. Existing ids never change.
- `saveSchemaFile` re-reads the file first. If its text differs from `file.text`, it throws and writes nothing.

- [ ] **Step 1: Write the failing tests**

```ts
test("reads the spec's example file")                          // deep-equals the same object written in the test
test("accepts comments, trailing commas, single quotes and quoted keys")
test("a url in a string isn't mistaken for a comment")          // previewUrl "http://localhost:3000/{slug}"
test("ignores defineSchema in comments and strings")
test.each([["posts: makePosts()"], ["...shared"], ["title: `a${b}`"], ["a: 1, a: 2"], ["unclosed: {"]])("rejects %s with a line and column")
test("formatting is stable, and matches the documented style")  // exact text for one schema covering every layout rule
test("read(format(x)) equals x")                                // quotes, backslashes, newlines, unicode, empty objects
test("rewriting keeps everything outside the schema")           // CRLF, a leading comment, an extra export
test("fills missing ids for collections, singletons, blocks and fields, and leaves others alone")
test("saving refuses when the file changed in the meantime, and leaves it alone")
test("reading a file never runs it")                            // a file with a top-level `throw` still loads
test("the starter file loads")
test("a missing file is a SchemaFileError naming the path")
```

- [ ] **Step 2: Run** `pnpm vitest run schema-file`. Expected: FAIL, `read.ts` not found.
- [ ] **Step 3: Implement.** `read.ts` is a small recursive-descent parser over the text. CRLF files keep CRLF.
- [ ] **Step 4: Run** `pnpm check`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(server): read and write the schema file`

---

### Task 3: Comparing and merging schemas

**Files:** Create `packages/schema/src/{diff,convert,merge}.ts`, export from `validate.ts`. Test: `packages/schema/test/{diff,merge}.test.ts`.

**Interfaces (produces):**
```ts
type Owner = { kind: "collection" | "singleton" | "block"; id: string; name: string }
type Change =
  | { kind: "addOwner" | "dropOwner"; owner: Owner }
  | { kind: "renameOwner"; owner: Owner; from: string }                       // owner is the new version
  | { kind: "addField" | "dropField"; owner: Owner; field: ParsedField }
  | { kind: "renameField"; owner: Owner; field: ParsedField; from: string }
  | { kind: "changeField"; owner: Owner; from: ParsedField; to: ParsedField }
function diffSchemas(from: ParsedSchema, to: ParsedSchema): Change[]
function describeChange(change: Change): string                               // 'Rename field "title" to "headline" in "posts"'
function convertValue(from: ParsedField, to: ParsedField, value: unknown): { value: unknown; lost: boolean }
function sameSchema(a: SchemaDef, b: SchemaDef): boolean                      // ignores key order and pulledRevision
type Conflict = { path: string; live: unknown; local: unknown }               // undefined means "deleted"
function mergeSchemas(input: { base: SchemaDef; live: SchemaDef; local: SchemaDef; prefer?: "live" | "local" }): { schema: SchemaDef; conflicts: Conflict[] }
```

**Rules:**
- A renamed and changed field yields both changes. Fields of an added or dropped owner aren't listed separately.
- `to`, `from` and `allow` are compared by id, so renaming their target isn't a change. `icon`, `previewUrl` and order produce no `Change`, but `sameSchema` does see `icon` and `previewUrl`.
- `convertValue` handles one scalar or relation value, following the "What counts as losing content" table, in `validateEntry`'s normalised form. Block items are filtered by the server, which needs both schemas.
- Merging works on one item at a time: an owner's own settings, or one field. Unchanged on one side takes the other side. Changed equally on both sides is fine. Otherwise it's a conflict, settled by `prefer` if given.
- Adding or changing a field on one side, in an owner deleted on the other, is a conflict on the owner.
- References follow ids through the merge, so a live rename also updates local fields that point to it.
- Local order is kept, and live additions go last.

- [ ] **Step 1: Write the failing tests**

```ts
// diff
test.each(changeCases)        // one row per Change kind, for collection, singleton and block -> exact Change[]
test("swapped names are two renames")
test("a new id with an old name is a drop and an add")
test("renaming a collection doesn't change relations to it")
test("icon, previewUrl and order are not changes")
test.each(convertCases)       // one row per scalar or relation line of the content table
// merge
test("takes live additions, renames and deletions the local file doesn't have")
test("keeps local changes made since the last deploy")
test("the same change on both sides is not a conflict")
test("different changes to one field are a conflict with both versions")
test("changes to different fields of one collection are not a conflict")
test("prefer settles conflicts either way")
test("a live rename updates local references to it")
test("deleting an owner that gained a field on the other side is a conflict")
```

- [ ] **Step 2: Run** `pnpm vitest run packages/schema`. Expected: FAIL, `diff.ts` not found.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `pnpm check`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(schema): compare and merge schemas`

---

### Task 4: Migrating tables and content

**Files:** Create `packages/server/src/migrate/{plan,execute,content}.ts`. Modify `db/tables.ts`. Test: `packages/server/test/migrate.test.ts`.

**Interfaces (produces):**
```ts
type Loss = { path: string; message: string; entries: number }       // entries = distinct entry ids, counting both stages once
type MigrationPlan = { changes: Change[]; losses: Loss[]; blocked: Loss[]; warnings: string[] }
function planMigration(trx: Kysely<any>, from: ParsedSchema, to: ParsedSchema): Promise<MigrationPlan>   // only reads
function executeMigration(trx: Kysely<any>, kind: Db["kind"], from: ParsedSchema, to: ParsedSchema): Promise<void>
// tables.ts, all taking a transaction; createTables stays and uses them
function createEntity(trx, kind, entity), dropEntity(trx, entity), addField(trx, kind, entity, field), dropField(trx, entity, field)
```

**Order inside `executeMigration`:**
1. Read and convert stored content, including blocks, while the old names still apply. Page through entries 500 at a time.
2. Drop indexes of dropped and changed fields (SQLite refuses to drop an indexed column), then link tables, columns and tables.
3. Rename through temporary names, `_tmp_<ownerId>` and `_tmp_<fieldId>`, always, so swaps and case-only renames work. Link tables follow their owner and field.
4. Create tables, columns, link tables and indexes.

A field that moves between a column and a link table, or to another column type, gets its new place under a temporary name first. Converted values are copied there before the old place is dropped. Converting doesn't change `version` or `updatedAt`.

- [ ] **Step 1: Write the failing tests** (inside `describeEachDb`). Each builds content with a store on the old schema, migrates, and reads it back with a store on the new one, checking both draft and published.

```ts
test("adds collections, singletons, fields and links")
test("renames keep content: field, collection, link table, block and block field")
test("swapping two field names keeps each value with its id")
test("a rename that only changes case works")                          // title -> tiTle
test("drops fields and collections, including unique and linked ones")
test.each(conversionCases)                                             // each table row -> kept values, and losses[].entries
test("removing a select option clears only entries using it")
test("removing a block from allow removes only those items")
test("dropping something unused reports no loss")
test("planMigration changes nothing")                                  // compare every table before and after
test("making a field unique is blocked when values repeat or are too long")
test("a dropped unique field can be replaced by a new one with its name")
test("turning required on warns with the number of published entries missing a value")
test("converts more than 500 entries")
test("a failure partway leaves tables and content as they were")       // throw after executeMigration, inside the transaction
```

- [ ] **Step 2: Run** `pnpm vitest run migrate`. Expected: FAIL, `plan.ts` not found.
- [ ] **Step 3: Implement.** `planMigration` and `executeMigration` must share the scanning in `content.ts`, so a loss that is reported is exactly the loss that happens.
- [ ] **Step 4: Run** `pnpm check`. Expected: PASS on both databases.
- [ ] **Step 5: Commit** `feat(server): migrate tables and content`

---

### Task 5: Revisions and applying a schema

**Files:** Create `packages/server/src/migrate/{revisions,apply}.ts`. Modify `server.ts`, `index.ts`. Test: `packages/server/test/apply.test.ts`, `packages/server/test/api.test.ts`.

**Interfaces (produces):**
```ts
type Revision = { id: string; seq: number; source: "file" | "live"; schema: SchemaDef; createdAt: string }
function listRevisions(db: Kysely<any>): Promise<Revision[]>          // oldest first; [] when the table doesn't exist
class MigrationError extends Error { reason: "unpulled" | "destructive" | "blocked" | "unsupported"; plan?: MigrationPlan }
type ApplyOptions = { source: "file" | "live"; allowDestructive?: boolean }
function checkSchema(db: Db, next: SchemaDef): Promise<MigrationPlan>                   // only reads; throws "unpulled" and "unsupported" like applySchema
function applySchema(db: Db, next: SchemaDef, options: ApplyOptions): Promise<MigrationPlan>   // throws MigrationError
// RunningServer gains:
reload(schema: SchemaDef, options?: { allowDestructive?: boolean }): Promise<MigrationPlan>
```

**Rules:**
- Table `_schema_revisions`: `id` (`r_` plus 12 random characters), `seq` (unique), `source`, `schema` (JSON without `pulledRevision`), `createdAt`.
- Everything happens in one transaction that first takes a lock, before creating the revisions table. Postgres: `pg_advisory_xact_lock(727001)`. SQLite: create the one-row table `_schema_lock` if missing, then update it, which takes the write lock.
- If `sameSchema(next, current)`, do nothing. Otherwise record a revision, even when no table changes.
- **Deploy guard**, for source `file`: let L be the newest `live` revision. If L exists, `next.pulledRevision` isn't L's id, and `next` isn't the same as the current schema, fail with `unpulled` before anything else.
- `destructive` is thrown when there are losses without `allowDestructive`. `blocked` is thrown regardless.
- A database that has powcket's tables but no revisions came from milestone 1. Fail with `unsupported`, saying to use a new database.
- `startServer` uses `applySchema` with source `file`, so it now fails instead of ignoring schema changes.
- `reload` applies first and switches to the new schema only on success.

- [ ] **Step 1: Write the failing tests** (inside `describeEachDb`, except the last three)

```ts
test("the first run creates tables and one file revision")
test("applying the same schema again adds nothing")
test("a change to an icon is recorded without touching tables")
test("losses need allowDestructive, and nothing changes without it")
test("blocked changes fail even with allowDestructive")
test("a file without the live edit is stopped before anything changes")
test("a file that pulled the live edit is accepted")
test("an old branch is still stopped after someone else pulled and deployed")
test("a live edit made after the last pull is stopped")
test("a file identical to the live schema is accepted without a pull")
test("a database from milestone 1 is reported as unsupported")
// SQLite file
test("two processes starting on a new database both succeed, with one revision")      // spawn two child processes
// api.test.ts
test("reload serves the new schema, and keeps the old one when it fails")
test("startServer applies a changed schema to existing content")
```

- [ ] **Step 2: Run** `pnpm vitest run apply api`. Expected: FAIL.
- [ ] **Step 3: Implement.** The two-process test also runs on real Postgres when `TEST_DATABASE_URL` is set.
- [ ] **Step 4: Run** `pnpm check`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(server): apply schemas with revisions and a deploy guard`

---

### Task 6: Pulling live edits

**Files:** Create `packages/server/src/migrate/pull.ts`. Test: `packages/server/test/pull.test.ts`.

**Interfaces (produces):**
```ts
type PullResult = { schema: SchemaDef; conflicts: Conflict[]; changes: Change[] }     // changes: local file -> result
function pullSchema(db: Db, local: SchemaDef, prefer?: "live" | "local"): Promise<PullResult | null>   // null: nothing to pull
```

**Rules:**
- The first unseen live revision is the first one after `local.pulledRevision`, or the first of all if the file has no marker or the database doesn't know it. None means `null`.
- The base for the merge is the revision just before that one, or an empty schema if it's the very first. The live side is the newest revision of any source, which includes deploys by teammates.
- Without conflicts, the result is checked with `parseSchema` and gets `pulledRevision` set to the newest live revision. A merge that isn't a valid schema (for example, two fields with one name) throws `SchemaError`. With conflicts, `changes` is empty and the caller must not save `schema`.

- [ ] **Step 1: Write the failing tests** (inside `describeEachDb`)

```ts
test("brings in live edits and marks the file")                   // then applySchema(file) succeeds and changes nothing
test("keeps local changes that aren't deployed yet")
test("returns null when there is nothing new, including right after a pull")
test("only brings in edits made since the last pull")
test("an old branch gets the edits a teammate already pulled and deployed")
test("reports conflicts and settles them with prefer")
test("two fields with the same name are reported, not merged")
```

- [ ] **Step 2: Run** `pnpm vitest run pull`. Expected: FAIL, `pull.ts` not found.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `pnpm check`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(server): pull live schema edits`

---

### Task 7: `powcket check`, `apply`, `pull` and `start`

**Files:** Create `packages/server/src/cli.ts`, `src/cli/{check,apply,pull,start,output}.ts`. Modify `packages/server/package.json` (`"bin": { "powcket": "./src/cli.ts" }`), `db/open.ts`. Test: `packages/server/test/cli.test.ts`.

**Interfaces (produces):**
```ts
type Io = { out(text: string): void; error(text: string): void; confirm?(question: string, signal: AbortSignal): Promise<boolean>; signal: AbortSignal }
function runCli(args: string[], io: Io): Promise<number>            // exit code
function openExisting(url: string): Db                              // read-only for SQLite; throws if the file doesn't exist
function formatPlan(plan: MigrationPlan): string
```

| Command | Does | Exit code |
|---|---|---|
| `check` | Shows what deploying the file would do. Changes nothing | 0 if it would succeed, else 1 |
| `apply [--allow-destructive]` | Applies the file | 0, or 1 with the reason |
| `pull [--prefer live\|local]` | Merges live edits into the file | 0, or 1 on conflicts, leaving the file alone |
| `start [--port]` | Applies the file, then serves until stopped | 1 if it can't apply |
| none, `--help`, `--version` | Usage or version | 0 |

- Shared options: `--schema <path>` (default `./powcket.schema.ts`) and `--database <url>` (default `DATABASE_URL`, then `./powcket-data/data.db`).
- Unknown commands or options print usage and exit with 2.
- Missing ids fail every command here, with "run `powcket dev` to add them". Only `dev` writes ids.
- `check` treats a SQLite file that doesn't exist as an empty database, and says so. `pull` reports it as an error.
- Expected errors print one clear message without a stack trace. Database addresses are never printed, because they contain passwords.

Example of a refused deploy:
```
This database has schema edits that powcket.schema.ts doesn't include.
Run `powcket pull` with this database, commit the result, then deploy again.
Nothing was changed.
```

- [ ] **Step 1: Write the failing tests**, calling `runCli` with SQLite files in a temporary folder

```ts
test("check lists changes and losses, and leaves the database as it was")
test("check on a missing database says it's empty, and doesn't create it")
test("apply refuses to lose content, then does it with --allow-destructive")
test("the whole live edit story")       // apply; live edit; change the file; check -> 1; apply -> 1; pull -> 0; check -> 0; apply -> 0
test("pull shows conflicts and leaves the file alone; --prefer settles them")
test("pull on a mistyped path reports it, and doesn't create a database")
test("missing ids, a broken file and a missing file each give one clear message and exit 1")
test("start serves until stopped, and exits 1 when the guard stops it")
test("unknown commands and options exit 2 with usage")
test("messages never contain the database address")      // postgres://user:secret@127.0.0.1:1/x
test("the bin file runs under plain node")               // spawn `node cli.ts --version`
```

- [ ] **Step 2: Run** `pnpm vitest run cli`. Expected: FAIL, `cli.ts` not found.
- [ ] **Step 3: Implement.** `cli.ts` only calls `runCli` when run directly, and turns SIGINT and SIGTERM into `io.signal`.
- [ ] **Step 4: Run** `pnpm check`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(server): add check, apply, pull and start commands`

---

### Task 8: `powcket dev`

**Files:** Create `packages/server/src/cli/dev.ts`. Test: `packages/server/test/dev.test.ts`.

**Interfaces:** `runCli(["dev", ...])`, with options `--port`, `--schema` and `--database`.

**Rules:**
- No schema file: write `STARTER_FILE` and say so. Missing ids: write them to the file and list what was added.
- Prints the API address, the database kind and the schema path. No admin address until milestone 4.
- Watches the folder rather than the file, because many editors replace files when saving. Waits 100 ms after the last change, and ignores saves that don't change the text, including its own.
- Each change: load, fill ids, `reload`, print the changes. Any error prints a message and keeps the last working schema.
- Losses ask `Delete this content? (y/N)`. Anything but `y` or `yes` keeps the old schema. Without a terminal, refuse and mention `powcket apply --allow-destructive`. A newer save cancels an open question.
- Starting with losses asks the same question before serving, and exits with 1 if declined.

- [ ] **Step 1: Write the failing tests**, using real files and HTTP requests

```ts
test("starts in an empty folder and creates a schema file")
test("adds missing ids to the file, keeping what's outside the schema")
test("a saved change is served without a restart, and content is kept")       // add a field, then use it over HTTP
test("a half-typed file keeps the last schema, and recovers when fixed")
test("asks before losing content: no keeps it, yes deletes it")
test("without a terminal it refuses to lose content")
test("a file replaced by rename is noticed")
test("stops cleanly and releases the port and database")
```

- [ ] **Step 2: Run** `pnpm vitest run dev`. Expected: FAIL.
- [ ] **Step 3: Implement.** Tests wait for expected output through `Io`, never for a fixed time.
- [ ] **Step 4: Run** `pnpm check` three times. Expected: PASS each time, so the watcher tests aren't flaky.
- [ ] **Step 5: Commit** `feat(server): add dev command`

---

### Task 9: Try it for real, and document it

**Files:** Modify `README.md`, `docs/measurements.md`, the spec, `examples/quickstart/package.json`, `.github/workflows/ci.yml`.

- [ ] **Step 1: Run the real command line** in a temporary copy of the quickstart, on SQLite: start `powcket dev`, create content through the SDK, rename a field in the file, read the content back, then drop the field and confirm it refuses without a terminal. Repeat the rename once against a Postgres socket server from PGlite. Expected: content survives every step. Fix anything found by adding a failing test to the owning task's test file first.
- [ ] **Step 2: Measure** startup and idle memory again, with the method in `docs/measurements.md`. Expected: within the proposed budgets of 1 second and 128 MB.
- [ ] **Step 3: Document** the commands, the rename and deletion behaviour, and the live edit flow in the README. Say that while a new version starts, an older one still running on the same database may fail on renamed or dropped fields.
- [ ] **Step 4: Update the spec** with "Decisions this plan adds to the spec" and the content table.
- [ ] **Step 5: Add `powcket check`** against the CI Postgres service as a smoke test.
- [ ] **Step 6: Run** `pnpm check`. Expected: PASS.
- [ ] **Step 7: Commit** `docs: describe the schema lifecycle`

## Left for later milestones

- Pulling by server address, and `powcket types --url` (3)
- Unlocking production, confirming losses in the admin, and telling other running instances about a live edit (5)
- Filling slugs for entries that existed before a slug field was added
- The other deferred minors from milestone 1
