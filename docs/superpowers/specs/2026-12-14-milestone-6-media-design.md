# Milestone 6: media

This builds on the v1 design (`2026-12-12-powcket-v1-design.md`) and the designs of milestones 4 and 5, which all still hold. Media fields already exist in the schema, but they only hold an id that nothing checks. There are no file records, no uploads, and the admin shows "No file yet".

**Status:** approved on 2026-12-14.

## Intent

Editors upload images and documents in the admin, find them again in a media library, and choose them for media fields, also inside blocks. Websites get the file's address and details through the SDK. Each powcket can serve its files from its own domain, which an owner changes in Settings without a developer.

**Why:** without files, nobody can build a real site with powcket. A news post needs a cover and a whitepaper needs its PDF.

## Decided by you

- Anyone with a file's link can open it. The link contains a long random id.
- Uploads and downloads go through powcket, for disk and for S3-compatible storage.
- The files domain can be changed in the admin's settings, and each site can have its own.

Everything else here is my call.

## Goals

- Upload by button or by dropping files, several at once, with progress.
- A media library: search, filter by kind, see details, write alt text, copy the link, delete.
- Media fields that work in entries and in blocks.
- `include` returns the file's details, fully typed.
- Files on the server's disk by default, or in S3-compatible storage (AWS, Cloudflare R2, MinIO and others).
- A files domain setting per site.

## Non-goals

- Resizing, cropping or converting images. Websites get the file as it was uploaded. (The library makes its own small previews, see below.)
- Private files and expiring links.
- Several files in one media field. Use a block or a collection.
- Images inside rich text, folders, tags, and limiting a field to one kind of file.
- Uploading through the SDK. Scripts can use the REST route, which the README will show with `curl`.
- A command that moves files between disk and S3. Copying the folder works, because both use the same paths.
- Several sites in one powcket. See "Many sites".

## Anti-goals (it has failed if)

- An uploaded file can run as a script on the admin's address.
- Deleting a file breaks a page without the person being told where it is used.
- A wrong files domain locks anyone out of the admin.
- A large upload or download is held in memory as a whole.
- A published read, or a token with the `read` scope, reveals files that no published entry uses.
- Setup needs more than Node, or a large new dependency.

## Approaches considered

| Approach | Trade-off | Result |
|---|---|---|
| Through powcket | Same on disk and S3, private bucket, stable addresses. The server carries the traffic, which a CDN can take over | **Picked by you** |
| Straight to and from the bucket | Little traffic for the server. Needs public access and CORS on the bucket, a second path for disk, and addresses tied to the bucket | Rejected |
| Files in the database | One thing to back up, but it grows fast | Rejected |

## Files on the server

**Record.** A `_files` table, created at start like the account tables:

| Column | |
|---|---|
| `id` | `crypto.randomUUID()`, which has 122 random bits |
| `name` | The file name as used in the address: lowercase letters, digits, `-` and `.`, at most 100 characters, with the extension kept. Never starts with `_`. `file` if nothing is left |
| `originalName` | As uploaded, shown and searched in the admin |
| `type`, `size` | MIME type and bytes |
| `width`, `height` | For images powcket can read, otherwise null |
| `alt` | Text, empty by default |
| `thumbnail` | Name of the preview file, or null |
| `createdAt`, `createdBy` | `createdBy` uses the same format as `updatedBy` on entries |

A file's content never changes. Replacing an image means uploading a new file and choosing it.

**Type.** The browser's claim isn't trusted. powcket recognises PNG, JPEG, GIF, WebP, AVIF and PDF by their first bytes. Other types follow from the extension, using a short fixed list, and unknown ones are `application/octet-stream`. A file whose extension says image but whose bytes don't match is stored as `application/octet-stream`.

**Width and height** are read from the start of PNG, JPEG, GIF, WebP and AVIF files by a small reader of our own. For JPEG it takes the rotation stored by cameras into account. If they can't be found, they are null and the upload still succeeds.

### Storage

An interface with four operations: `put`, `get` (with an optional byte range), `delete` and `check`. Both versions use the key `files/<id>/<name>`.

- **Disk:** writes to a temporary name in the same folder and renames it when complete.
- **S3:** plain `fetch` with request signing (Signature Version 4) written by us, so there is no AWS SDK. Uploads are one streamed `PUT`.

One option chooses between them, the way `DATABASE_URL` does:

| `--files` or `POWCKET_FILES` | |
|---|---|
| Not set | A `files` folder next to the SQLite file. With Postgres, `./powcket-data`. For an in-memory database, a temporary folder removed on close |
| A path | That folder |
| `s3://bucket` or `s3://bucket/prefix` | S3. Uses the standard `AWS_REGION`, `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`, `AWS_SESSION_TOKEN` and, for other providers, `AWS_ENDPOINT_URL_S3` (which also switches to path-style addresses) |

Keys and secrets only come from the environment. They are never in the database or the admin.

`dev` and `start` print a "Files" line next to "Database". If the storage check fails, the server prints why and still starts, because content works without it.

### Upload

`POST /api/files?name=photo.jpg` with the file as the request body, not a form. Needs `write`. Answers with the file's details.

- This one route is exempt from the JSON-only rule and the 5 MB limit. The origin check still applies, so another website can't upload through a visitor's browser.
- The limit is 50 MB by default, changed with `--max-upload <MB>` or `POWCKET_MAX_UPLOAD`. It is checked against `Content-Length`, which is required, and counted again while streaming.
- The file is stored first, then recorded. If recording fails, the stored file is removed. A crash in between can leave a file that nothing refers to, which wastes space but does no harm.

### Download

`GET /files/<id>/<name>`, open to everyone, also `HEAD`. Both the id and the name have to match a record.

- `Cache-Control: public, max-age=31536000, immutable`, an `ETag`, and `304` answers.
- Single byte ranges, because Safari needs them to play video.
- `X-Content-Type-Options: nosniff` on every file, and `Access-Control-Allow-Origin: *`.
- PNG, JPEG, GIF, WebP, AVIF, PDF, MP4, WebM, MP3, WAV and plain text open in the browser. **Everything else downloads**, including SVG and HTML, with `Content-Disposition: attachment` and a `Content-Security-Policy` of `default-src 'none'; sandbox`. SVGs still work in an `<img>`, because browsers ignore the download header there.
- Missing files answer `404` with `no-store`.

### Other routes

| Route | Needs | |
|---|---|---|
| `GET /api/files` | `drafts` | Newest first. `search`, `kind` (`image`, `video`, `document`, `other`), `limit`, `offset`. Includes the total |
| `GET /api/files/:id` | `drafts` | Details, and where the file is used |
| `PATCH /api/files/:id` | `write` | Changes `alt` |
| `PUT /api/files/:id/thumbnail` | `write` | See "Previews in the library" |
| `DELETE /api/files/:id` | `write` | Refused with `409 in_use` and the list of entries if the file is used, unless `?force=true` |
| `GET` and `PUT /api/settings/files` | `manage` | The files domain |

Listing needs `drafts` and not `read`, because the list would give away the links of unpublished files.

### Using files in content

- Choosing a file that doesn't exist is refused, the same way as for relations. An id an entry already holds is accepted, so a deleted file, or an id from before this milestone, doesn't block other changes.
- **Where a file is used** is found by looking in every media column, and by searching the stored text of blocks fields for the id, in drafts and published versions. Each result has the collection, entry id, title and whether the published version uses it.
- Deleting removes the record first and the stored file after it. Entries keep the id, and reads give `null` for it.

## SDK

```ts
const posts = await cms.posts.find({ include: { cover: true, body: true } })
posts[0].cover?.url     // "https://assets.example.com/files/3f…/photo.jpg"
posts[0].cover?.width   // number | null
```

```ts
type MediaFile = {
  id: string; url: string; name: string; type: string; size: number
  width: number | null; height: number | null; alt: string
}
```

- `include: { cover: true }` gives `MediaFile | null`, also when the field is required, because the file may have been deleted. Without `include` it stays `{ id }`.
- `include: { body: true }` on a blocks field fills in media as well as relations.
- `name` is the name as uploaded. Who uploaded a file is never part of content answers.
- Included files count towards the existing limit of 20,000 added entries.

## The files domain

The database stores ids, never addresses. The address is put together when powcket answers, from the first of these that is set:

1. the files domain from Settings
2. `--public-url`
3. the address the request came in on

**Setting it.** Settings gets a **Files** screen, for owners:

```
Files domain
[ https://assets.example.com            ]
Point this domain at powcket, or at a CDN in front of it, before you save.
Leave it empty to use https://cms.example.com.

Storage   S3, bucket "my-files"                (set when the server starts)

                                           [ Check and save ]
```

- It must be an `https://` address without a path (`http://` is accepted for localhost).
- **Check and save** has powcket request `/files/check` on the new domain, which answers with a random id that belongs to this powcket. If it doesn't match or can't be reached, the screen says so and offers **Save anyway**, because some networks don't let a server reach its own public address. The request doesn't follow redirects and stops after 5 seconds, and the answer only says whether it matched.
- It takes effect at once, on every copy of the server, because it is read from the database when needed.
- The current CMS address is refused as a files domain. If it becomes the same as `--public-url` later, the setting is ignored.

**What the files domain serves.** When a request arrives on the files domain, only `/files/` answers. The admin and API aren't reachable there, so an uploaded file never shares an address with someone's session.

**After a change,** old links on the CMS domain keep working. A previous files domain works as long as it still points to powcket. Static sites need a rebuild. The screen and the README say this.

**Pointing the domain straight at a bucket** works, because the paths are the same, but then the bucket has to be public and the download rule for SVG and HTML has to be set up there. The README explains it as an advanced option. The admin always loads files through powcket's own address, so it keeps working.

## Many sites

The v1 design stands: each site is its own isolated powcket with its own database. The files domain is stored in that database, so every site has its own without anything shared between them. Sites can share one bucket by using a different prefix each, such as `s3://files/site-a`.

A cloud version needs two more things that don't belong in powcket itself: proving that a customer owns a domain, and HTTPS certificates for it. Nothing here gets in the way of that.

## Admin

### Media library

Replaces "Soon" in the sidebar, for owners and editors, at `/admin/media`.

```
Media  128 files                                      [ Upload ]
[ Search names        ] [ Kind  All v ]
+--------+ +--------+ +--------+ +--------+ | [ preview        ]
|        | |        | |  PDF   | |        | | team-photo.jpg
|  img   | |  img   | |        | |  img   | | JPEG, 2.1 MB, 3000 x 2000
+--------+ +--------+ +--------+ +--------+ | Alt text
team-ph…   hero.webp  report.pdf logo.svg   | [                ]
                                            | Used in 2 entries
                                            |   News: Spring hours
                                            | [ Copy link ]
              [ Load more ]                 | [ Delete file ]
```

- A grid of 40 files at a time with **Load more**. The address keeps the search, kind and selected file.
- Files can be dropped anywhere on the page. Each upload shows its progress, and a failed one says why and can be retried. Three upload at a time.
- Alt text saves when leaving the field, and says "Saved".
- **Delete** lists the entries that use the file first, with links, and says that visitors may still see cached copies for a while.

### Media field

- **Empty:** "Choose a file" and "Upload", and files can be dropped on it.
- **Filled:** a preview, the name, kind and size, with **Replace** and **Remove**. If an image has no alt text, it says so and links to the file in the library.
- **File deleted:** "This file was deleted", with Replace and Remove.
- **Choose a file** opens a dialog with the same grid, search and upload. A finished upload is selected straight away.
- Uploading doesn't hold up autosave. The field changes once the upload is done. If the person leaves during an upload, they are warned.

### Previews in the library

Without resizing, a page of 40 camera photos would load hundreds of megabytes. So the admin makes a small preview (at most 400 pixels, WebP or PNG) in the browser right after an upload and sends it to powcket, which stores it as `_thumb.webp` or `_thumb.png` next to the file. powcket accepts at most 500 kB and checks that it's an image. Files without a preview, such as those uploaded by a script, show the original if it is under 1 MB, and otherwise an icon.

These previews are only for the admin and aren't part of the SDK.

### Accessibility

As in milestone 4: full keyboard use, including the grid and dialog, AA contrast, and upload progress announced without flooding a screen reader. Dropping files always has a button that does the same.

## Documentation

README: replace "Media" under "Coming later" with how to use it; storage options; the files domain, with Caddy and nginx examples; nginx's `client_max_body_size`, which is 1 MB by default; backing up the files folder as well as the database; and that several copies of the server need S3 or a shared folder.

## Verification

- **Both databases** run the file, usage and include tests. **Both storages** run one shared test suite, S3 against a small fake server in the tests. CI also runs it against MinIO.
- **Request signing** is checked against AWS's published examples.
- **Permissions:** every new route against every role and scope, as in the existing tests.
- **Safety:** SVG and HTML download; a disguised file isn't served as an image; names such as `../../x` and `con.png` are harmless; an upload from another origin is refused; only `/files/` answers on the files domain.
- **Memory:** uploading and downloading a 50 MB file raises memory by far less than its size. Recorded in `docs/measurements.md`.
- **Types:** tests for `include` on media, in entries, nested relations and blocks, including code that must not compile.
- **End to end:** upload by button and by drop, choose a file in an entry and in a block, publish, read it through the API, open its address, delete it while in use, and change the files domain. Plus accessibility checks and screenshots of the new screens in light and dark.
- A last check by hand against a real bucket needs an account, so that one is yours.

## Left to the builder

Component structure, exact wording, the list of extensions, and how progress is drawn, following the existing admin.
