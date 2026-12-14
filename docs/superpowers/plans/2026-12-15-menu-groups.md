# Menu Groups Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Owners put collections and singletons into named, ordered groups that open and close in the left menu.

**Architecture:** The schema gets an optional ordered list, `menu`. `@powcket/schema` checks, compares and merges it, so the server's file, apply, pull and lock handling carry it without new code. The admin turns the schema into menu sections in one function that the left menu, the first page and the builder share.

**Tech Stack:** TypeScript, Zod, React, TanStack Router and Query, dnd-kit, Vitest, Playwright.

**Spec:** `docs/superpowers/specs/2026-12-15-menu-groups-design.md`

## Global Constraints

- `menu: { label: string; icon?: string; items: string[] }[]`. `label` is 1 to 60 characters and no two groups share one. Default icon: `folder`.
- A menu change is a display change. It never touches content, tables, the API, addresses or SDK types.
- Groups come first, then ungrouped types under Collections and Singletons. Headings and groups with nothing in them aren't shown. Without `menu`, the menu is as before.
- dnd-kit stays in the builder's chunk, not the main bundle.
- The summary line is exactly `Change the menu groups`.

## Review Focus

1. A type is deleted while it is in a group: the menu drops it, the schema stays valid, and nothing says the menu changed too. (Tasks 1 and 4)
2. A schema from before this feature, or with `menu: []`: the same as no groups, and no change is reported. (Tasks 1 and 3)
3. A group is renamed letter by letter in the builder, through an empty or a repeated name: the input keeps focus, the problem shows next to it, and Save waits. (Task 5)
4. A closed group holds the open page, by a link or a reload: the group opens, so the page can be found. (Task 3)
5. The browser blocks storage: the menu still works and only forgets. (Task 3)

### Task 1: `menu` in `@powcket/schema`

**Files:** Create `packages/schema/src/menu.ts`, `packages/schema/test/menu.test.ts`. Modify `define.ts`, `parse.ts`, `diff.ts`, `merge.ts`, `validate.ts`, and `packages/server/src/migrate/{content,plan}.ts` for the new kind of change.

**Produces:**
- `MenuGroup = { label: string; icon?: string; items: readonly string[] }`, exported from `@powcket/schema`; `SchemaDef.menu?: readonly MenuGroup[]`
- `menuById(schema: SchemaDef, has?: (id: string) => boolean): MenuGroup[]`: items as ids, without those `has` refuses
- `sameMenu(a: readonly MenuGroup[], b: readonly MenuGroup[]): boolean`
- `ParsedSchema.menu: MenuGroup[]` (items as ids), `Change` gains `{ kind: "changeMenu" }` (no `owner`), in `DISPLAY_CHANGES`

- [ ] Tests for `parseSchema`: accepts a menu that mixes collections and singletons; refuses an unknown item at `menu.0.items` (`there is no collection or singleton named "x"`), an item in two places (`has "news" twice` / `"news" is already in "Pages"`), a blank label at `menu.0.label` (`needs a name`) and a repeated one (`is the name of another group`)
- [ ] Tests for `diffSchemas`: none for renaming or deleting a type in a group, or for `[]` against nothing; `changeMenu` for label, icon, order and membership; `describeChange` gives `Change the menu groups`
- [ ] Tests for `mergeSchemas`: live only, local only, both the same, both different (conflict at `menu`, and `prefer` each way), a type renamed on the other side, and a type deleted on the other side while this one reorders
- [ ] Test for `sameSchema`: notices a menu change, and takes `[]` as nothing
- [ ] Run, see them fail, implement, run `npx vitest run packages/schema`, commit

### Task 2: the server carries it

**Files:** Tests only, in `packages/server/test/{schema-file,apply,pull}.test.ts`. Change code only where they fail.

- [ ] A file with `menu` is read, written back in the same order, and read again as the same schema
- [ ] Applying a menu keeps every entry and records a revision; applying it again changes nothing
- [ ] `pull` brings a live menu into a file that has none, and reports a conflict when both changed
- [ ] Run `npx vitest run packages/server`, commit

### Task 3: the left menu

**Files:** Create `apps/admin/src/schema/menu.ts`, `apps/admin/src/components/openGroups.ts`, `apps/admin/test/menu.test.ts`. Modify `Shell.tsx`, `EntityIcon.tsx`, `icons.ts`, `routes/home.tsx`, `test/shell.test.tsx`.

**Produces:**
- `MenuType = { kind: "collection" | "singleton"; name: string; def: EntityDef }`
- `menuSections(schema: SchemaDef): { groups: { label: string; icon?: string; types: MenuType[] }[]; collections: MenuType[]; singletons: MenuType[] }`. Skips unknown names. Keeps empty groups, which the left menu leaves out
- `readOpenGroups(): string[]`, `saveOpenGroups(labels: string[]): void`, in `localStorage` under `powcket-menu`
- `EntityKind` gains `"group"`, default icon `folder`

- [ ] Tests for `menuSections`: mixed kinds, order, ungrouped types, unknown names, no `menu`
- [ ] Shell tests: groups start closed as buttons with `aria-expanded="false"`; a click shows the types and is remembered after a new render; opening `/admin/c/<type in a group>` opens its group without remembering it; closing that group marks its button as current; an empty group isn't shown; the first page is the first type in the menu; blocked storage doesn't throw
- [ ] Implement, run, commit

### Task 4: builder operations

**Files:** Create `apps/admin/src/builder/menu.ts`, `apps/admin/test/builder-menu.test.ts`. Modify `draft.ts` (`renameType`, `deleteType`, `countChanges`).

**Produces** (all return a new `SchemaDef`; `at` is the group's index; `menu` is left out when the last group goes):
- `addGroup(schema, label, items?: readonly string[])`, `setGroup(schema, at, { label?: string; icon?: string | undefined })`, `deleteGroup(schema, at)`, `moveGroup(schema, at, to)`
- `placeTypes(schema, names: readonly string[], at: number | null)`: takes them out of every group, then puts them at the end of group `at`
- `moveType(schema, at, name, to)`, `groupOf(schema, name): number | null`

- [ ] Tests for each, plus: a renamed type keeps its place, a deleted one leaves, `countChanges` counts any number of menu edits as one and a type's deletion as only itself
- [ ] Implement, run, commit

### Task 5: Content types

**Files:** Create `apps/admin/src/builder/MenuGroups.tsx`, `apps/admin/test/menu-groups.test.tsx`. Modify `BuilderPage.tsx`, `TypeList.tsx`, `TypeSettings.tsx`.

- The address is `?type=menu`. `Menu groups` is the first link in the Types list. The field settings column is hidden there.
- A group row: Move handle, icon picker, Name input, `Delete <name>`, its types (Move handle, icon, label, `Take <type> out of <group>`), `Add types`.
- `Add types` is a dialog with a checkbox per type that isn't in this group, saying `In <group>` where it is in another.
- `TypeSettings` gets a `Menu group` select (None and each group) and a `New group` key, for collections and singletons.

- [ ] Tests: add, rename (through an empty name, keeping focus), icon, delete, add types from another group, take out, move with the keyboard, read-only while locked, the select and `New group` on a type, and saving sends `menu`
- [ ] Implement, run `npx vitest run apps/admin`, commit

### Task 6: labels everywhere

**Files:** Modify `apps/admin/src/schema/label.ts` (`labelOf(name: string, def?: { label?: string | undefined }): string`) and every place outside `builder/` that calls it. Test: `apps/admin/test/labels.test.tsx`.

- [ ] Test with labels on a collection, a singleton, a block and a field: the left menu, list heading, table column, filter, editor breadcrumb, singleton heading, field, block card, Add block menu, relation picker and API page show them
- [ ] Implement, run, commit

### Task 7: the whole thing

**Files:** Create `apps/admin/e2e/menu-groups.spec.ts`. Modify `e2e/a11y.spec.ts`, `docs/schema.md`, `docs/content-types.md`, `CHANGELOG.md`, and screenshots.

- [ ] End to end: make a group with the keyboard, add types, save, see it in the left menu, reload, and find the group in the file
- [ ] axe on the menu with a group open and on the panel, light and dark
- [ ] Docs and screenshots
- [ ] `pnpm check`, `pnpm build` and the whole e2e suite, commit
