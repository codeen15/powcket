# Changing content types

Owners can also change content types in the admin, under Content types. Pick a collection, singleton or block on
the left, its fields are in the middle, and the selected field's settings are on the right. Add fields from Add
field, drag them (or move them with the keyboard) to reorder them, and rename anything: renames keep existing
values. Nothing is written until you choose Save changes and confirm the summary of what will change. If a change
would delete content, the summary says how many entries, and you have to tick "Delete this content" first.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="../apps/admin/e2e/screenshots/builder-dark.png">
  <img src="../apps/admin/e2e/screenshots/builder-light.png" alt="The content type builder: collections on the left, the fields of the selected one in the middle, and the settings of the selected field on the right">
</picture>

## Menu groups

When the left menu gets long, put the collections and singletons that belong together in a group. Choose Menu groups,
the first entry under Content types, then New group, then Add types.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="../apps/admin/e2e/screenshots/menu-groups-dark.png">
  <img src="../apps/admin/e2e/screenshots/menu-groups-light.png" alt="Menu groups in Content types, with two groups and the types in each. The left menu shows the same groups, one of them open">
</picture>

- Groups come first in the left menu, in the order you give them. Types in no group follow, under Collections and
  Singletons.
- Drag groups and types to reorder them, or move them with the keyboard. A type is in one group at most, so adding it to
  another moves it. You can also choose the group in a type's own settings, under Menu group.
- Deleting a group, or taking a type out of one, only changes the menu. The types, their content and the API stay as
  they are.
- The groups are the same for everyone. Which ones are open is up to each person, and their browser remembers it.

The groups are part of the schema, under [`menu`](schema.md#menu-groups), so they are saved, locked and pulled like the
rest of it.

## In dev

With `powcket dev`, saving writes `powcket.schema.ts`, just as if you had edited it yourself, and the database
follows. Commit the file as usual. If the file changed on disk since the builder loaded it, saving stops and offers
to reload, so neither change is lost without you knowing.

## In production

With `powcket start`, content types are locked: they match the schema file you deployed. An owner can choose
Unlock editing. Saves then apply to the live site at once, as schema edits stored in the database. The file on the
server isn't changed. Lock again when you're done.

Edits made in production have to reach your code before your next deploy:

1. Run `powcket pull --database <address>`. It adds the live edits to your local `powcket.schema.ts`. If you can't
   reach the database, use `powcket pull --url <address of the server>` with a `drafts` token in `POWCKET_TOKEN`.
2. Commit the file and deploy it.

If you deploy a changed file that doesn't include the database's live edits, `start` stops before changing anything
and asks you to pull first. `apply` and `check` stop the same way for any file without them, even the one you
deployed. Restarting the server on the same file you deployed, without pulling, is fine: it keeps using the live
edits, and prints a reminder to run `powcket pull`.

If you run several copies of the server on one database, each one picks up the others' live edits within a few
seconds.

To change them in a file instead, see [The schema file](schema.md).
