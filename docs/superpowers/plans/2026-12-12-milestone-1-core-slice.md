# Milestone 1: Core Slice Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A script can create, publish and query fully typed posts and block-based pages through the SDK, with identical results on SQLite and Postgres.

**Architecture:** `@powcket/schema` defines the schema format, its inferred types and its validation. `powcket` (server) turns a parsed schema into real tables through Kysely and exposes a REST API with Hono. `@powcket/sdk` is a small fetch client whose types come only from the user's `Schema` type.

**Tech Stack:** Node >=24, pnpm, TypeScript 7, Kysely 0.29, `node:sqlite`, `pg`, PGlite (tests only), Hono 5, Zod 4, Vitest 5.

**Spec:** `docs/superpowers/specs/2026-12-12-powcket-v1-design.md`

## Global Constraints

- Node `>=24`. No native dependencies, Docker or Redis.
- Licenses: `packages/server` is `AGPL-3.0-only`. `packages/schema` and `packages/sdk` are `MIT` and never import from `packages/server`.
- `@powcket/sdk` has no runtime dependencies. It may use `import type` from `@powcket/schema`.
- Source runs directly under Node's type stripping: `.ts` import extensions, `erasableSyntaxOnly`, `verbatimModuleSyntax`. There is no build step in this milestone.
- Every server test that touches a database runs on SQLite and PGlite, and on real Postgres when `TEST_DATABASE_URL` is set.
- Reads return published content unless `stage: "draft"` is given.
- Block items are stored by block id and field id, never by name.
- No auth exists until milestone 3, so the server only listens on loopback addresses.

## Decisions this plan adds to the spec

- **Stages move here from milestone 3.** Rows are keyed by `(id, stage)`, so publish and unpublish belong with the first tables. Milestone 3 keeps auth, roles and token scopes.
- **No custom SQLite dialect.** Kysely's `SqliteDialect` accepts a thin wrapper around `node:sqlite`.
- **Drafts may be incomplete.** `required` is enforced on publish. Draft reads therefore type every field as nullable, and published reads type required fields as non-null.
- **Relations are always nullable when included,** even if required, because the target may be deleted or unpublished.
- **Relations not included** come back as `{ id }`. Media also returns `{ id }` until milestone 6.
- **Dates, JSON, rich text and blocks are stored as text** on both databases. Postgres text columns use `collate "C"`. This keeps sorting and matching identical.
- **`version`** is an integer column, raised on every draft change and copied on publish. Later milestones use it for "changed since publish" and edit conflicts.

## Review Focus

1. `where: { slug: undefined }` (a missing route param): must throw, not silently return the first entry. Tested in Task 9.
2. Published page pointing at an unpublished or deleted entry: returns `null` (or omits it from a list) and never exposes draft data. Tested in Tasks 6 and 7.
3. Titles with no Latin letters, or only emoji: still get a usable, unique slug. Tested in Tasks 3 and 5.
4. Filters with hundreds of ids: work rather than failing on URL length. Tested in Task 9.
5. Draft slug freed and reused while the old one is still live: publishing reports a conflict naming the field, and the live entry is untouched. Tested in Task 5.

## File Structure

```
package.json, pnpm-workspace.yaml, tsconfig.json, vitest.config.ts, .gitattributes, .gitignore
LICENSE                              AGPL-3.0, with a README note on the MIT packages
packages/schema/src/
  define.ts      schema input types, defineSchema
  infer.ts       Entry, EntryInput and related types
  parse.ts       parseSchema -> ParsedSchema, SchemaError
  values.ts      validateEntry, missingRequired, slugify
  index.ts       exports define + infer        ("@powcket/schema")
  validate.ts    exports parse + values        ("@powcket/schema/validate", uses Zod)
packages/server/src/
  errors.ts      ApiError
  db/open.ts     openDatabase, Db
  db/sqlite.ts   node:sqlite wrapper and pragmas
  db/tables.ts   createTables, name helpers
  content/codec.ts    entry values <-> column values
  content/query.ts    parseQuery, where/orderBy to SQL
  content/include.ts  batched relation and block loading
  content/store.ts    createStore
  api/app.ts     createApp (Hono routes)
  server.ts      startServer
  index.ts       exports startServer, createApp, openDatabase
packages/server/test/{databases,fixtures}.ts   shared helpers
packages/sdk/src/{types,client,errors,index}.ts
examples/quickstart/{powcket.schema,main}.ts
.github/workflows/ci.yml
```

Package `exports` point at `src/*.ts`. Milestone 8 adds builds and swaps them with `publishConfig`.

---

### Task 1: Workspace, `defineSchema` and `parseSchema`

**Files:**
- Create: root config files, `LICENSE`, `README.md`, `packages/schema/{package.json,LICENSE}`, `packages/schema/src/{define,parse,index,validate}.ts`
- Test: `packages/schema/test/parse.test.ts`

**Interfaces (produces):**
```ts
// define.ts
type Common = { id?: string; required?: boolean }
type SimpleField =
  | Common & { type: "text"; unique?: boolean }
  | Common & { type: "slug"; from?: string }
  | Common & { type: "number"; unique?: boolean }
  | Common & { type: "richtext" | "boolean" | "date" | "media" | "json" }
  | Common & { type: "select"; options: readonly string[] }
  | Common & { type: "relation"; to: string; many?: boolean }
type BlocksField = Common & { type: "blocks"; allow: readonly string[] }
type EntityDef = { id?: string; icon?: string; previewUrl?: string; fields: Readonly<Record<string, SimpleField | BlocksField>> }
type BlockDef = { id?: string; icon?: string; fields: Readonly<Record<string, SimpleField>> }
type SchemaDef = { collections: Readonly<Record<string, EntityDef>>; singletons?: ...EntityDef; blocks?: ...BlockDef }
function defineSchema<const S extends SchemaDef>(schema: S): S

// parse.ts
type ParsedField = (SimpleField | BlocksField) & { id: string; name: string }
type ParsedEntity = { id: string; name: string; kind: "collection" | "singleton"; fields: Map<string, ParsedField> }
type ParsedBlock = { id: string; name: string; fields: Map<string, ParsedField> }
type ParsedSchema = { entities: Map<string, ParsedEntity>; blocks: Map<string, ParsedBlock>; blocksById: Map<string, ParsedBlock> }
type Issue = { path: string; message: string }
class SchemaError extends Error { issues: Issue[] }
function parseSchema(input: unknown): ParsedSchema   // throws SchemaError with every issue
```

**Rules for `parseSchema`:**
- Names match `/^[a-z][a-zA-Z0-9]{0,29}$/`, so `entity__field` always fits Postgres's 63-byte limit.
- Collection and singleton names are unique together, ignoring case. Field names are unique within their owner, ignoring case (SQLite ignores case).
- Reserved entity names: `then`, `constructor`. Reserved field names: `id`, `stage`, `version`, `createdAt`, `updatedAt`, `publishedAt`, `constructor`. Blocks also reserve `type`.
- Ids are required and match `/^[csbf]_[a-z0-9]{2,16}$/`, with prefix `c` collection, `s` singleton, `b` block, `f` field. Entity and block ids are unique across the schema, and field ids within their owner.
- `relation.to` names a collection. `allow` names existing blocks and isn't empty. `slug.from` names a text field in the same entity. `select.options` is non-empty with no duplicates. Unknown keys are errors.

- [ ] **Step 1: Create the workspace.** Root `package.json`: private, `type: module`, `engines.node: ">=24"`, scripts `test` (`vitest run`), `typecheck` (`tsc -p .`), `check` (both). `tsconfig.json`: `strict`, `noEmit`, `module: NodeNext`, `target: ES2024`, `allowImportingTsExtensions`, `erasableSyntaxOnly`, `verbatimModuleSyntax`, `noUncheckedIndexedAccess`, `skipLibCheck`, `types: ["node"]`. `.gitattributes`: `* text=auto eol=lf`. `.gitignore`: `node_modules`, `powcket-data`, `dist`, `coverage`. Fetch the AGPL text from `https://www.gnu.org/licenses/agpl-3.0.txt`.

- [ ] **Step 2: Write the failing tests**

```ts
const base = { collections: { posts: { id: "c_posts", fields: { title: { id: "f_title", type: "text" } } } } }
const issuesOf = (s: unknown) => { try { parseSchema(s); return [] } catch (e) { return (e as SchemaError).issues } }

test("parses a valid schema", () => {
  const posts = parseSchema(base).entities.get("posts")!
  expect(posts).toMatchObject({ id: "c_posts", kind: "collection" })
  expect(posts.fields.get("title")).toMatchObject({ id: "f_title", name: "title", type: "text" })
})
test.each([
  ["missing id",        (s) => delete s.collections.posts.id,                                   "collections.posts.id"],
  ["bad name",          (s) => (s.collections["My Posts"] = s.collections.posts),               "collections.My Posts"],
  ["reserved entity",   (s) => (s.collections.then = { id: "c_then", fields: {} }),             "collections.then"],
  ["reserved field",    (s) => (s.collections.posts.fields.stage = { id: "f_st", type: "text" }), "collections.posts.fields.stage"],
  ["case-only clash",   (s) => (s.collections.posts.fields.tiTle = { id: "f_t2", type: "text" }), "collections.posts.fields.tiTle"],
  ["unknown relation",  (s) => (s.collections.posts.fields.a = { id: "f_aa", type: "relation", to: "nope" }), "collections.posts.fields.a.to"],
  ["unknown block",     (s) => (s.collections.posts.fields.b = { id: "f_bb", type: "blocks", allow: ["nope"] }), "collections.posts.fields.b.allow"],
  ["duplicate field id",(s) => (s.collections.posts.fields.c = { id: "f_title", type: "text" }), "collections.posts.fields.c.id"],
  ["bad slug source",   (s) => (s.collections.posts.fields.d = { id: "f_dd", type: "slug", from: "nope" }), "collections.posts.fields.d.from"],
  ["unknown key",       (s) => (s.collections.posts.fields.title.requird = true),                "collections.posts.fields.title.requird"],
])("rejects %s", (_n, mutate: (s: any) => void, path) => {
  const s = structuredClone(base) as any; mutate(s)
  expect(issuesOf(s).map((i) => i.path)).toContain(path)
})
test("rejects blocks inside blocks")        // block field type "blocks" -> issue at blocks.hero.fields.x.type
test("reports every issue at once")         // two mistakes -> two issues
```

- [ ] **Step 3: Run** `pnpm vitest run packages/schema`. Expected: FAIL, `parse.ts` not found.
- [ ] **Step 4: Implement** the interfaces above. Zod checks the shape (strict objects, discriminated union on `type`), then a second pass checks names, ids and references. Skip the second pass if the shape is invalid.
- [ ] **Step 5: Run** `pnpm check`. Expected: PASS.
- [ ] **Step 6: Commit** `feat(schema): define and parse schemas`

---

### Task 2: Inferred entry types

**Files:** Create `packages/schema/src/infer.ts`. Test: `packages/schema/test/infer.test-d.ts` (checked by `pnpm typecheck`).

**Interfaces (produces):**
```ts
type Stage = "draft" | "published"
type Ref = { id: string }
type RefInput = string | Ref
type JsonValue = string | number | boolean | null | JsonValue[] | { [k: string]: JsonValue }
type RichText = { type: "doc"; content?: JsonValue[] }
type System = { id: string; createdAt: string; updatedAt: string; publishedAt: string | null }
type Entry<S extends SchemaDef, E extends EntityDef, St extends Stage = "published", I = {}>
type EntryInput<S extends SchemaDef, E extends EntityDef>   // every key optional, every value nullable
```

This structure was tested with TypeScript 7 and handles circular relations. Keep it:
```ts
type Nullable<F, St, T> = St extends "draft" ? T | null : F extends { required: true } ? T : T | null
type SubInclude<I> = I extends { include: infer X } ? X : {}
type Related<S, F, St, I> = F["to"] extends keyof S["collections"] ? Entry<S, S["collections"][F["to"]], St, SubInclude<I>> : never
// N is a naked parameter so the union distributes, giving one member per block
type BlockItem<S, N, St, I> = N extends keyof BlocksOf<S>
  ? Simplify<{ id: string; type: N } & { [K in keyof BlocksOf<S>[N]["fields"]]: FieldOut<S, BlocksOf<S>[N]["fields"][K], St, I> }> : never
// FieldOut for relations: [I] extends [true | object] ? included : not included; I is `false` when absent
```

| Field | Output | Input |
|---|---|---|
| text, slug | `string` | `string` |
| date | `string` (ISO) | `string \| Date` |
| number, boolean | same | same |
| select | union of options | union of options |
| richtext / json | `RichText` / `JsonValue` | same |
| media | `Ref` | `RefInput` |
| relation | `Ref`; included: `Entry \| null` | `RefInput` |
| relation, many | `Ref[]`; included: `Entry[]` | `readonly RefInput[]` |
| blocks | `BlockItem[]`, never null | `readonly ({ type; id? } & fields)[]` |

- [ ] **Step 1: Write the failing type tests** using a schema with `authors` (required `name`, many-relation `posts`), `posts` (required `title`, select `kind` of `"a" | "b"`, relation `author`, blocks `body` allowing `hero` and `quote`) and an extra `unused` block:

```ts
expectTypeOf<Post["title"]>().toEqualTypeOf<string>()
expectTypeOf<Post["kind"]>().toEqualTypeOf<"a" | "b" | null>()
expectTypeOf<Post["author"]>().toEqualTypeOf<{ id: string } | null>()
expectTypeOf<Draft["title"]>().toEqualTypeOf<string | null>()
expectTypeOf<Extract<Post["body"][number], { type: "hero" }>["heading"]>().toEqualTypeOf<string>()
expectTypeOf<Post["body"][number]["type"]>().toEqualTypeOf<"hero" | "quote">()      // not "unused"
expectTypeOf<NonNullable<WithAuthor["author"]>["name"]>().toEqualTypeOf<string>()   // I = { author: true }
expectTypeOf<NonNullable<Nested["author"]>["posts"][number]["title"]>().toEqualTypeOf<string>() // I = { author: { include: { posts: true } } }
const ok: PostInput = { title: "x", author: "id", body: [{ type: "hero", heading: "x" }] }
// @ts-expect-error not an option
const bad1: PostInput = { kind: "c" }
// @ts-expect-error field belongs to another block
const bad2: PostInput = { body: [{ type: "hero", by: "id" }] }
```

- [ ] **Step 2: Run** `pnpm typecheck`. Expected: FAIL, `infer.ts` not found.
- [ ] **Step 3: Implement** the types.
- [ ] **Step 4: Run** `pnpm typecheck`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(schema): infer entry types`

---

### Task 3: Value validation and slugs

**Files:** Create `packages/schema/src/values.ts`. Test: `packages/schema/test/values.test.ts`.

**Interfaces:**
- Consumes: `ParsedSchema`, `ParsedEntity`, `Issue`.
- Produces:
```ts
type StoredBlock = { i: string; b: string; f: Record<string, unknown> }  // item id, block id, values by field id
function validateEntry(schema: ParsedSchema, entity: ParsedEntity, input: unknown): { data: Record<string, unknown>; issues: Issue[] }
function missingRequired(schema: ParsedSchema, entity: ParsedEntity, data: Record<string, unknown>): Issue[]
function slugify(text: string): string   // "" when nothing usable remains
```
`data` holds only the keys given, normalised: references become id strings, many-relations become de-duplicated `string[]`, dates become `toISOString()` form, and blocks become `StoredBlock[]` with an item id from `crypto.randomUUID()` when absent. `null` clears a field; for many-relations and blocks it becomes `[]`.

- [ ] **Step 1: Write the failing tests**

```ts
// each row: field, input -> normalised value
date  "2026-01-02"                    -> "2026-01-02T00:00:00.000Z"
date  "2026-01-02T10:00:00+07:00"     -> "2026-01-02T03:00:00.000Z"
author { id: "a1" }                   -> "a1"
tags  ["t1", { id: "t2" }, "t1"]      -> ["t1", "t2"]
body  [{ type: "hero", id: "x", heading: "Hi" }] -> [{ i: "x", b: "b_hero", f: { f_head: "Hi" } }]
body  null                            -> []
// each row: field, input -> issue path
title 5 -> "title"; titel "x" -> "titel"; kind "c" -> "kind"; price Infinity -> "price"
title "a\u0000b" -> "title"                          // Postgres can't store NUL; nested JSON strings too
date "tomorrow" -> "date"; date "2026-01-02T10:00" -> "date"   // no offset is ambiguous
slug "Not A Slug" -> "slug"; text { type: "para" } -> "text"   // richtext must be a doc
body [{ type: "nope" }] -> "body.0.type"; body [{ type: "hero", headng: "x" }] -> "body.0.headng"
// missingRequired
{}, { title: null }, { title: "  " } -> ["title"]; hero without required heading -> ["body.0.heading"]
0 and false count as present
// slugify
"Héllo, World!" -> "hello-world"; "  a -- b " -> "a-b"; "新闻 2026" -> "新闻-2026"; "हिन्दी" -> "हिन्दी"; "🎉" -> ""
```

- [ ] **Step 2: Run** `pnpm vitest run packages/schema`. Expected: FAIL, `values.ts` not found.
- [ ] **Step 3: Implement.** `slugify`: NFKD, strip `̀-ͯ`, NFC, lowercase, turn runs outside `\p{L}\p{M}\p{N}` into `-`, trim dashes, cut to 80 characters without splitting a surrogate pair. A valid slug is non-empty and equals `slugify(itself)`.
- [ ] **Step 4: Run** the same command. Expected: PASS.
- [ ] **Step 5: Commit** `feat(schema): validate entry values`

---

### Task 4: Databases and tables

**Files:** Create `packages/server/{package.json,LICENSE}`, `src/db/{open,sqlite,tables}.ts`, `test/{databases,fixtures}.ts`. Test: `packages/server/test/tables.test.ts`.

**Interfaces (produces):**
```ts
type Db = { kysely: Kysely<any>; kind: "sqlite" | "postgres"; close(): Promise<void> }
function openDatabase(url: string): Db            // postgres:// or postgresql:// -> pg, anything else -> SQLite path or ":memory:"
function createTables(db: Db, schema: ParsedSchema): Promise<void>   // safe to run repeatedly
function joinTable(entity: ParsedEntity, field: ParsedField): string // "posts__tags"
// test/databases.ts
function describeEachDb(name: string, fn: (open: () => Promise<Db>) => void): void  // a fresh, empty database per open()
// test/fixtures.ts
const blogSchema   // authors, tags, posts, pages, singleton siteSettings, blocks hero + quote
```

**Table rules:**
- Table per entity, column per field, both using their schema names. Primary key `(id, stage)`.
- System columns: `id`, `stage`, `version`, `createdAt`, `updatedAt`, `publishedAt`.
- All field columns are nullable. Number is `double precision`. Boolean is `boolean` on Postgres and `integer` on SQLite. Everything else is `text`, with `collate "C"` on Postgres.
- Many-relations have no column. Their table has `source_id`, `stage`, `target_id`, `position`, with primary key `(source_id, stage, position)` and an index on `(target_id, stage)`.
- Slug fields and `unique: true` fields get unique index `uq_<entityId>_<fieldId>` on `(stage, field)`.

- [ ] **Step 1: Write the failing tests** (inside `describeEachDb`)

```ts
test("creates tables twice without error")
test("same id can exist once per stage")             // draft + published ok, second draft rejects
test("unique applies within a stage only")           // same slug in draft and published ok, twice in draft rejects
test("sorts text identically", ...)                  // ["b","B","a","É","_"] ascending -> ["B","_","a","b","É"]
test("a failed transaction leaves nothing behind")
// SQLite only
test("creates missing parent folders and reopens the file with its data")
```

- [ ] **Step 2: Run** `pnpm vitest run packages/server`. Expected: FAIL, `open.ts` not found.
- [ ] **Step 3: Implement.** Wrap `DatabaseSync` for `SqliteDialect`:
```ts
prepare(sql) { const s = raw.prepare(sql); return {
  reader: s.columns().length > 0, all: (p) => s.all(...p), run: (p) => s.run(...p), iterate: (p) => s.iterate(...p) } }
```
Pragmas: `journal_mode = WAL`, `synchronous = NORMAL`, `busy_timeout = 5000`. Tests use Kysely's `PGliteDialect`. With `TEST_DATABASE_URL`, each `open()` creates its own Postgres schema, sets `search_path` through the connection options, and drops it on close.
- [ ] **Step 4: Run** the same command. Expected: PASS on both databases.
- [ ] **Step 5: Commit** `feat(server): open databases and create tables`

---

### Task 5: Writing and publishing

**Files:** Create `packages/server/src/{errors.ts,content/codec.ts,content/store.ts}`. Test: `packages/server/test/store.test.ts`.

**Interfaces:**
- Consumes: `Db`, `createTables`, `validateEntry`, `missingRequired`, `slugify`.
- Produces:
```ts
class ApiError extends Error { status: number; code: "bad_query" | "not_found" | "conflict" | "invalid" | "unsupported_media" | "too_large"; issues: Issue[] }
type EntryJson = Record<string, unknown> & { id: string }
function createStore(db: Db, schema: ParsedSchema): Store
interface Store {
  create(entity: string, input: unknown): Promise<EntryJson>               // returns the draft
  update(entity: string, id: string, input: unknown): Promise<EntryJson>   // returns the draft
  delete(entity: string, id: string): Promise<void>
  publish(entity: string, id: string): Promise<EntryJson>                  // returns the published entry
  unpublish(entity: string, id: string): Promise<EntryJson>                // returns the draft
  updateSingleton(name: string, input: unknown): Promise<EntryJson>        // creates it if absent
}
const SINGLETON_ID = "singleton"
// codec.ts
function toColumns(entity: ParsedEntity, data: Record<string, unknown>, kind: Db["kind"]): Record<string, unknown>
function fromRow(schema: ParsedSchema, entity: ParsedEntity, row: Record<string, unknown>, many: Map<string, string[]>): EntryJson
```

**Rules:**
- Every write is one transaction. `updatedAt` and `version` change on each draft write.
- Referenced entries, including those inside blocks, must exist as drafts. Otherwise `invalid`, with the field's path.
- A slug with `from` is generated on create only, when no slug is given. Use `slugify(source)`, or the first 8 characters of the entry id if that's empty. If taken in the draft stage, add `-2`, `-3` and so on. Look the names up before inserting, because an error inside a Postgres transaction ends it.
- Unique violations become `conflict` with the field's path. SQLite: `errcode` 2067, column named in the message. Postgres: `code` 23505, `constraint` gives `uq_<entityId>_<fieldId>`.
- `publishedAt` is set on first publish and kept on republish. Unpublish clears it and deletes the published row.
- Deleting removes both stages and the entry's own join rows. References to it are left in place and read as `null` when included.
- Reading blocks skips block ids and field ids that no longer exist in the schema.

- [ ] **Step 1: Write the failing tests** (inside `describeEachDb`)

```ts
test("creates a draft and returns normalised values")       // author "a1" -> { id: "a1" }, tags keep order, booleans are true/false
test("update changes only the given fields")                // tags untouched when absent, replaced when given
test("rejects unknown fields with invalid and a path")
test("rejects a reference to a missing entry")              // path "author"; inside a block "body.0.by"
test("generates slugs")                                     // "Hi", "Hi", "🎉" -> "hi", "hi-2", id.slice(0, 8)
test("an explicit duplicate slug is a conflict on slug")
test("publish requires required fields")                    // invalid, path "title"; nothing is published
test("editing a published entry leaves the published row alone")
test("republish keeps publishedAt")
test("unpublish is safe to repeat")
test("publishing a slug that is still live elsewhere is a conflict")
  // A("x") published, A draft -> "y", B draft "x"; publish(B) -> conflict on slug; A's published row still "x"
test("blocks are stored by id")                             // raw column JSON contains "b_hero" and "f_head", not "hero" or "heading"
test("blocks removed from the schema are skipped on read")
test("a failed write changes nothing")                      // bad reference during update: title and tags unchanged
test("update, publish, unpublish and delete on a missing id are not_found")
test("updateSingleton creates, then updates")
```

- [ ] **Step 2: Run** `pnpm vitest run packages/server/test/store.test.ts`. Expected: FAIL, `store.ts` not found.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the same command. Expected: PASS on both databases.
- [ ] **Step 5: Commit** `feat(server): write and publish entries`

---

### Task 6: Querying

**Files:** Create `packages/server/src/content/query.ts`. Modify `content/store.ts`. Test: `packages/server/test/query.test.ts`.

**Interfaces (produces):**
```ts
type Query = { where?: WhereJson; include?: IncludeJson; orderBy?: OrderJson | OrderJson[]; limit: number; offset: number; stage: Stage }
function parseQuery(schema: ParsedSchema, entity: ParsedEntity, raw: unknown): Query   // throws ApiError "bad_query" with paths
// added to Store
find(entity: string, raw: unknown): Promise<EntryJson[]>
count(entity: string, raw: unknown): Promise<number>
getSingleton(name: string, raw: unknown): Promise<EntryJson | null>
```

**Rules:**
- A plain value means `eq`, and `null` means "is null". Operators:

| Fields | Operators |
|---|---|
| text, slug, select, `id` | `eq ne in notIn gt gte lt lte contains startsWith isNull` |
| number, date, `createdAt updatedAt publishedAt` | `eq ne in notIn gt gte lt lte isNull` |
| boolean | `eq ne isNull` |
| relation | an id string, `null`, or a nested `where` on the target |
| relation, many | a nested `where`, meaning "at least one matches" |
| richtext, json, media, blocks | `isNull` |

- Date operands are normalised as in Task 3. An empty blocks list counts as null.
- `ne` and `notIn` also match empty values. `NOT` is the exact opposite of its content: `not coalesce((<expr>), false)`.
- `in: []` and `OR: []` match nothing. `notIn: []` and `AND: []` match everything.
- `contains` and `startsWith` ignore ASCII case: lowercase the operand's A-Z in JS, then `lower(col) like ? escape '\'`, with `%`, `_` and `\` escaped.
- Relation filters use `exists` against the target at the query's stage.
- `orderBy` accepts scalar and system fields, always nulls last, always ending with `id`. Default: `createdAt` descending.
- `limit` 1 to 500, default 50. `offset` 0 or more. At most 5 levels of `where` nesting and 100 conditions.

- [ ] **Step 1: Write the failing tests** (inside `describeEachDb`)

```ts
test("returns published entries by default and drafts on request")
test.each(operatorCases)        // one row per operator above -> expected titles
test("contains treats % and _ literally")                // "100%" doesn't match "1000"
test("ne and NOT include empty values")
test("empty lists and groups behave as documented")
test("filters through one and many relations")
test("published relation filters ignore the target's draft values")
  // author published as "Ann", draft renamed "Zed": { author: { name: "Zed" } } -> []
test("sorts nulls last in both directions and pages without repeats")  // 5 equal titles, limit 2 -> 5 unique ids
test("count ignores limit and returns a number")
test.each(["titel", "AND.0.titel", "author.nam", "title.equals", "limit", "orderBy.body"])("rejects %s with bad_query and that path")
test("rejects nesting beyond 5 levels")
test("getSingleton is null until published, and returns the draft on request")
```

- [ ] **Step 2: Run** `pnpm vitest run packages/server/test/query.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.** Only names found in `ParsedSchema` reach `sql.ref`. All values are bound parameters. Load many-relation ids for a result set in one query per field.
- [ ] **Step 4: Run** the same command. Expected: PASS on both databases.
- [ ] **Step 5: Commit** `feat(server): query entries`

---

### Task 7: Includes

**Files:** Create `packages/server/src/content/include.ts`. Modify `content/{query,store}.ts`. Test: `packages/server/test/include.test.ts`.

**Interfaces (produces):**
```ts
function applyIncludes(ctx: { db: Db; schema: ParsedSchema; stage: Stage }, entity: ParsedEntity, rows: EntryJson[], include: IncludeJson): Promise<void>  // fills rows in place
```

**Rules:** `true` or `{ include }` for relations, `true` for blocks and media. Depth limit 3. Targets load at the query's stage, in batches of 500 ids, with one query per field and target collection however many rows there are. Media stays `{ id }`. A missing single target becomes `null`, and a missing item in a list is dropped.

- [ ] **Step 1: Write the failing tests** (inside `describeEachDb`)

```ts
test("includes one, many (in order) and nested relations")
test("includes relations inside blocks")
test("an unpublished target is null in published reads and present in draft reads")
test("published reads include the target's published values, not its draft")
test("a deleted target is null, or dropped from a list")
test("circular includes stop at the requested depth, and depth 4 is bad_query")
test("uses the same number of queries for 1 row and 20 rows")   // count through Kysely's `log`; openDatabase takes an optional second argument { log }
```

- [ ] **Step 2: Run** `pnpm vitest run packages/server/test/include.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.** Give each row its own copy of a shared target, so filling one never changes another.
- [ ] **Step 4: Run** the same command. Expected: PASS on both databases.
- [ ] **Step 5: Commit** `feat(server): include relations and block references`

---

### Task 8: HTTP API

**Files:** Create `packages/server/src/{api/app,server,index}.ts`. Test: `packages/server/test/api.test.ts`.

**Interfaces (produces):**
```ts
function createApp(store: Store, schema: ParsedSchema): Hono
function startServer(options: { schema: SchemaDef; databaseUrl?: string; port?: number; host?: string }): Promise<{ url: string; close(): Promise<void> }>
// defaults: databaseUrl = DATABASE_URL or "./powcket-data/data.db", port 4400, host "127.0.0.1"
```

| Route | Result |
|---|---|
| `GET /api/health` | `{ data: "ok" }` |
| `GET /api/content/:collection?q=<json>` | `find` |
| `GET /api/content/:collection/count?q=<json>` | `count` |
| `POST /api/content/:collection/query` | `find`, query in the body |
| `POST /api/content/:collection/query/count` | `count`, query in the body |
| `POST /api/content/:collection` | `create`, 201 |
| `PATCH` / `DELETE /api/content/:collection/:id` | `update` / `delete` |
| `POST /api/content/:collection/:id/publish` and `/unpublish` | same names |
| `GET` / `PATCH /api/singletons/:name` | `getSingleton` / `updateSingleton` |
| `POST /api/singletons/:name/publish` and `/unpublish` | same names, with `SINGLETON_ID` |

- Success is `{ data }`, with `null` for delete. Failure is `{ error: { code, message, issues } }`.
- Status: `bad_query` 400, `not_found` 404, `conflict` 409, `too_large` 413, `unsupported_media` 415, `invalid` 422, otherwise `internal` 500.
- Every request that changes data, and both query POSTs, need `Content-Type: application/json`. This stops other websites from posting to the local server through a visitor's browser. No CORS headers until tokens exist.
- Bodies are limited to 5 MB.

- [ ] **Step 1: Write the failing tests** with `app.request`, on SQLite only

```ts
test("creates, publishes, finds, counts, updates, unpublishes and deletes over HTTP")
test("singleton routes work, and reject collection names with not_found")
test("unknown collections, including __proto__ and constructor, are not_found")
test("maps each error code to its status and shape")
test("malformed q and malformed bodies are 400 bad_query")
test("text/plain and missing content types are 415, and nothing is written")
test("a body over 5 MB is 413")
test("unexpected errors are 500 internal, without the original message")
test("startServer serves over a real port and stops cleanly")     // port 0
test("startServer refuses a non-loopback host")                   // "0.0.0.0" -> error mentioning authentication
```

- [ ] **Step 2: Run** `pnpm vitest run packages/server/test/api.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.** Allow `127.0.0.1`, `::1` and `localhost`. Log unexpected errors to stderr. `close()` stops the HTTP server, then the database.
- [ ] **Step 4: Run** the same command. Expected: PASS.
- [ ] **Step 5: Commit** `feat(server): add REST API`

---

### Task 9: SDK

**Files:** Create `packages/sdk/{package.json,LICENSE}`, `packages/sdk/src/{types,client,errors,index}.ts`. Test: `packages/sdk/test/{client.test.ts,client.test-d.ts}`.

**Interfaces:**
- Consumes: types from `@powcket/schema`, and Task 8's routes and shapes.
- Produces:
```ts
function createClient<S extends SchemaDef>(options: { url: string; token?: string; fetch?: typeof fetch }): Client<S>
type Client<S> = { [K in keyof S["collections"]]: Collection<S, S["collections"][K]> } & { [K in keyof NonNullable<S["singletons"]>]: Singleton<S, ...> }
interface Collection<S, E> {
  find<const Q extends FindQuery<S, E> = {}>(query?: Q): Promise<Entry<S, E, StageOf<Q>, IncludeOf<Q>>[]>
  findOne<const Q extends FindQuery<S, E> = {}>(query?: Q): Promise<Entry<S, E, StageOf<Q>, IncludeOf<Q>> | null>
  count(query?: { where?: Where<S, E>; stage?: Stage }): Promise<number>
  create(data: EntryInput<S, E>): Promise<Entry<S, E, "draft">>
  update(id: string, data: EntryInput<S, E>): Promise<Entry<S, E, "draft">>
  delete(id: string): Promise<void>
  publish(id: string): Promise<Entry<S, E, "published">>
  unpublish(id: string): Promise<Entry<S, E, "draft">>
}
interface Singleton<S, E> { get(query?), update(data), publish(), unpublish() }   // same result types; get may be null
class PowcketError extends Error { status: number; code: string; issues: { path: string; message: string }[] }
```
`Where`, `Include` and `OrderBy` follow Task 6's operator table and Task 7's rules. `stage` falls back to `"published"` when not given.

**Rules:** The client is a `Proxy`. It has no schema at runtime, so `update` and `publish` pick the singleton route when the first argument isn't a string. It returns `undefined` for `then` and symbols, so `await cms` doesn't hang. `url` works with or without a trailing slash or path. A token is sent as `Authorization: Bearer`. If the encoded query is over 2000 characters, use the POST query routes.

- [ ] **Step 1: Write the failing tests.** Runtime tests pass a `fetch` that calls a real `createApp` on in-memory SQLite.

```ts
test("full round trip for a collection and a singleton")
test("Date values are accepted in data and where")
test("undefined inside where throws before any request")
  // findOne({ where: { slug: undefined } }) -> TypeError naming "where.slug"; also nested and inside OR
test("undefined in data is ignored")
test("an id list of 500 works")                             // and used POST
test("update without an id throws instead of touching a singleton")  // cms.posts.update(undefined as any, {...}) -> TypeError
test("API errors become PowcketError with code and issues")
test("a non-JSON error page becomes PowcketError code bad_response")
test("awaiting the client returns it")
test("a url with a path and a trailing slash both work")
test("sends the token")
test("src has no runtime imports outside its own folder")   // read the files; only relative or `import type`
```
Type tests, against the Task 2 schema:
```ts
(await cms.posts.find({ include: { author: true } }))[0]!.author?.name            // string | undefined
(await cms.posts.find({ stage: "draft" }))[0]!.title                              // string | null
for (const b of post.body) if (b.type === "hero") b.heading                       // string
// @ts-expect-error for each: where { titel }, where { kind: "c" }, where { author: { nam } }, include { title: true },
//   top-level key "wher", comparing b.type with "unused", cms.nope, cms.siteSettings.find()
```

- [ ] **Step 2: Run** `pnpm check`. Expected: FAIL.
- [ ] **Step 3: Implement.** `update(x, y)`: with two arguments, the first must be a non-empty string, otherwise throw. `delete`, `publish` and `unpublish` also throw when passed an argument that isn't a non-empty string; `publish()` with no arguments is the singleton form.
- [ ] **Step 4: Run** `pnpm check`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(sdk): add typed client`

---

### Task 10: Quickstart, CI and measurements

**Files:** Create `examples/quickstart/{package.json,powcket.schema.ts,main.ts}`, `packages/server/test/quickstart.test.ts`, `packages/schema/test/boundaries.test.ts`, `.github/workflows/ci.yml`, `docs/measurements.md`. Modify `README.md`.

**Interfaces:** `main.ts` exports `run(options: { url: string }): Promise<{ posts: number; pageBlocks: string[]; firstAuthor: string | undefined }>`. Run directly, it starts a server and prints the result.

- [ ] **Step 1: Write the failing tests**

```ts
// quickstart.test.ts, on every database
expect(await run({ url })).toEqual({ posts: 2, pageBlocks: ["hero", "quote"], firstAuthor: "Ann" })
// boundaries.test.ts
test("MIT packages never import the AGPL server")           // scan packages/{schema,sdk}/src and their package.json
test("package licenses are as specified")
```

- [ ] **Step 2: Run** `pnpm vitest run quickstart boundaries`. Expected: quickstart FAILS.
- [ ] **Step 3: Implement.** The example has `authors`, `posts` and `pages`, creates an author, two posts and a page with a hero and a quote, publishes them and queries them with includes.
- [ ] **Step 4: Write CI.** On push and pull request, on Ubuntu and Windows with Node 24: `pnpm install --frozen-lockfile`, then `pnpm check`. A separate Ubuntu job adds a Postgres 17 service and sets `TEST_DATABASE_URL`.
- [ ] **Step 5: Run everything.** `pnpm check`, then `node examples/quickstart/main.ts` twice in a row. Expected: all PASS, and both runs print a result (the example uses `:memory:` unless `DATABASE_URL` is set).
- [ ] **Step 6: Measure** startup time and idle memory of `startServer` on SQLite, and record them with the machine and Node version in `docs/measurements.md`. Propose budgets there for you to confirm.
- [ ] **Step 7: Update the spec** for the changes under "Decisions this plan adds to the spec".
- [ ] **Step 8: Commit** `feat: add quickstart, CI and measurements`

## Left for later milestones

Schema changes to existing tables, `pull`, `check` and the CLI (2). Auth, token scopes, CORS and non-loopback hosts (3). Media records (6). Package builds and `npx powcket` (8).
