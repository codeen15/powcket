# Editing content

powcket has an admin for the people who write content. It runs inside the server, at `/admin`.

1. Start the server with `powcket dev` (or `powcket start`).
2. The first time, the terminal prints a link: "Open this link to create the owner account". Open it, then
   choose your email, name and password. The code in the link works once.
3. After that, open `/admin` on the server's address, such as http://127.0.0.1:4400/admin, and log in.

To let someone else in, an owner can make an invite under Settings, then Invites, or run `powcket invite`. Send
them the link.

Each collection has a list you can search, filter and sort, with 25 entries to a page. Select several entries
to publish, unpublish or delete them at once. Singletons, such as site settings, open straight in the editor.

## What the statuses mean

| Status | Meaning |
|---|---|
| Draft | Never published. Websites can't see it, unless they use a `drafts` or `write` token. |
| Published | Websites see exactly what you see in the editor. |
| Changed | Published, and edited since. Websites still see the published version until you choose Publish changes. |

## Publishing many entries together

Add entries that belong together to a release, and they go live at the same moment, right away or at a time you
choose. See [Content releases](content-releases.md).

## Saving

There is no Save button. Your changes are saved as a draft shortly after you stop typing, and the top of the
editor says "Saving…", "Saved" or "Not saved". Publishing is a separate step: choose Publish, or Publish changes
for an entry that's already published.

If the server can't be reached, "Not saved" appears with Retry. powcket tries again by itself a few times, and
keeps your changes in the meantime. If your session ends, you're asked to log in again, and nothing you typed is
lost.

## When two people edit the same entry

If someone else saves an entry while you're editing it, you see who it was, and your changes wait. Choose
Reload to see their version, which discards your unsaved changes, or Overwrite to save yours over theirs. If it
was you in another tab, it says so. If you find this out by publishing, you can only Reload, so you see their
version before anything is published.

## Seeing a draft on your website

Preview, at the top of the editor, shows the entry on your website next to its fields, before it's published. It
follows what you type as soon as that is saved. The button is there once [preview](preview.md) is set up.
