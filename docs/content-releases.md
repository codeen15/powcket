# Content releases

A release is a group of entries that go live at the same moment, right away or at a time you choose. Use one when
several entries belong together, such as a new page, the news about it, and the menu that links to both. Either all of
it goes live or nothing does.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="../apps/admin/e2e/screenshots/release-dark.png">
  <img src="../apps/admin/e2e/screenshots/release-light.png" alt="A scheduled release with three entries. One has changed since it was added, and one has a title that needs a value">
</picture>

## Make a release

Choose Add to release… in the editor, next to Publish. Pick a release, or New release… to make one. To add many
entries, select them in their list and choose Add to release… there. Singletons can be in a release too.

A release publishes **the latest draft** of each entry, so keep editing after you add it. An entry that is live can also
be taken down by a release: choose Unpublish it when you add it.

An entry can be in one upcoming release at a time. Adding it to another moves it. While it is in one, the editor says
which, and when that goes live.

## Publish or schedule it

Open the release under Releases. Anyone who can edit content can do this.

- **Publish now** publishes everything at once.
- **Schedule…** does it later, at a time in your own timezone. Entries can still be added, removed and edited until
  then. Change time… and Unschedule are there if plans change.

Scheduled releases go out by themselves while powcket is running, also when nobody has the admin open. If the server
was off at that time, the release goes out when it starts, and says that it was late.

A published release stays in the list as a record of what went out. It can't be changed or published again.

## When a release can't go out

Every entry is checked first. If one can't be published, for example because a required field is empty, **nothing goes
live**. The release says Failed, with a link to each entry to fix, and the sidebar shows how many releases failed. Fix
them, then publish or schedule the release again: a failed release doesn't try again by itself.

The Notes of a release show most of these problems beforehand, so look there before you schedule it.

A scheduled release also fails if whoever scheduled it can't publish any more, because their account was removed or
their token deleted. Someone who can still publish checks it and schedules it again.

If powcket itself runs into trouble at the scheduled time, such as a database that can't be written to, the release
stays Scheduled and powcket tries again every 15 seconds. The release says so after a minute, and the server's log
says what went wrong. Until it goes out you can still change it, unschedule it or delete it.

## Publishing one entry early

Publish, Unpublish and Delete still work for an entry that is in a release. They take it out of that release, and the
admin asks first.

## From a script

A `drafts` token can read releases, and a `write` token can change them. See [Accounts and tokens](accounts.md). Send
changes as JSON, with `Content-Type: application/json`.

| Request | Body |
|---|---|
| `GET /api/releases` | |
| `POST /api/releases` | `{ "name": "Spring launch" }` |
| `GET /api/releases/:id` | |
| `PATCH /api/releases/:id` | `{ "name": "Summer launch" }` |
| `DELETE /api/releases/:id` | |
| `PUT /api/releases/:id/items` | `{ "type": "news", "id": "…", "action": "publish" }`, or `"unpublish"`. Leave out `id` for a singleton |
| `DELETE /api/releases/:id/items/:type/:entryId` | Leave out `:entryId` for a singleton |
| `POST /api/releases/:id/publish` | |
| `POST /api/releases/:id/schedule` | `{ "at": "2027-03-16T09:00:00+08:00" }` |
| `POST /api/releases/:id/unschedule` | |
| `GET /api/releases/entries/:type` | |

The last one lists the entries of a type that are in a release. Publishing answers with the release. Look at its
`status`: `published`, or `failed` with the reasons in `problems`.

Websites need nothing new: they read the published entries as before, and [webhooks](webhooks.md) send the same events
as when each entry is published on its own.
