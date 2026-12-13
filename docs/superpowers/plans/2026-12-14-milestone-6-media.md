# Milestone 6: Media Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Editors upload files, find them in a media library and use them in media fields. Websites get the file's address and details through the SDK. Owners can change the domain files are served from.

**Architecture:** The server gains a `files/` folder: one module that recognises a file from its bytes, a storage interface with a disk and an S3 version, and a `Files` service that keeps records in `_files`. Content refers to files by id only, and addresses are put together when answering. The admin gets a lazy media library, a picker that shares its grid, an upload queue, and a Files settings screen.

**Tech Stack:** As milestone 5. No new dependencies: `node:crypto` signs S3 requests, `node:http`/`node:https` send them, `XMLHttpRequest` reports upload progress, and a canvas makes previews.

**Spec:** `docs/superpowers/specs/2026-12-14-milestone-6-media-design.md`, on top of the v1, milestone 4 and milestone 5 designs.

## Global Constraints

- All constraints from the earlier plans still apply: Node `>=24`, no native dependencies, `.ts` sources under type stripping, license boundaries, design tokens only, WCAG AA in both themes, full keyboard use, reduced motion, status never by colour alone.
- Anyone with a file's link can open it. Nothing but `/files/` is public. Listing files needs `drafts`.
- A file is never held in memory as a whole on the server, in either direction.
- Upload limit: 50 MB by default. 1 MB is 1024 × 1024 bytes. Previews: at most 400 pixels and 500 kB.
- Storage key: `files/<id>/<name>`, the same as the address path.
- Files open in the browser only if their type is PNG, JPEG, GIF, WebP, AVIF, PDF, MP4, WebM, MP3, WAV or plain text. Everything else is sent with `Content-Disposition: attachment` and `Content-Security-Policy: default-src 'none'; sandbox`.
- Every file answer has `X-Content-Type-Options: nosniff` and `Access-Control-Allow-Origin: *`. Found files have `Cache-Control: public, max-age=31536000, immutable`, missing ones `no-store`.
- S3 keys and secrets come only from the environment. They never reach the database, an answer or a log line.
- Every new `/api/` route goes in the table in `packages/server/test/permissions.test.ts`. That test fails if one is missing.
- Server tests run through `describeEachDb`.

## Decisions this plan adds to the spec

- **The base address is passed to reads.** `Store.find` and `Store.getSingleton` take `{ filesBase }`, and includes build `url` from it. The store itself knows nothing about requests.
- **The admin uses the path, not `url`:** `/files/<id>/<name>` on its own address, because its `img-src` is `'self'`.
- **API file objects** have the same shape as `MediaFile`, plus `path`, `thumbnailPath`, `kind`, `createdAt` and `createdBy` (`{ kind, name } | null`).
- **`kind`** comes from the type: `image/*` is `image`; `video/*` is `video`; PDF, text, Office and OpenDocument types are `document`; the rest, including audio, is `other`.
- **The instance id** for `/files/check` is a UUID in `_settings` under `instanceId`, made at start. The files domain is under `filesUrl`.
- **HEIC and TIFF images** are stored as `image/heic` and `image/tiff`, and the admin warns that most browsers can't show them.

## Review Focus

1. **File names that aren't plain Latin letters** ("報告 2026.pdf", "Café Menu.PDF", ".env", "no-extension"): the address has a clean name with the extension kept, and the admin and SDK still show the original. Tested in Task 1.
2. **A connection that drops halfway through an upload:** no record, no leftover temporary file, and the server keeps running. Tested in Task 3.
3. **An empty file:** refused with "The file is empty", not stored. Tested in Task 3.
4. **iPhone photos (HEIC) dragged in from a computer:** the upload works, and the library and the field say that most browsers can't show it, instead of a broken image. Tested in Task 7.
5. **The session ends during an upload:** the upload shows as failed with Retry, and nothing typed in the open entry is lost. Tested in Task 8.

## File Structure

```
packages/server/src/files/
  inspect.ts      type, kind, clean name, and image size from the first bytes
  storage.ts      the Storage interface, and opening one from --files
  disk.ts         storage on disk
  s3.ts           storage in S3
  sign.ts         Signature Version 4
  files.ts        the Files service: records, upload, list, change, delete
  usage.ts        which entries use a file
  domain.ts       instance id, the files domain, and the base address
packages/server/src/api/files.ts          /api/files, /api/settings/files and /files/*
packages/server/src/{server,cli}.ts, api/app.ts, cli/{dev,start}.ts, errors.ts
packages/server/src/content/{links,include,store}.ts, auth/tables.ts
packages/schema/src/infer.ts              MediaFile, and media in Included types
apps/admin/src/api/files.ts               requests and queries
apps/admin/src/media/
  uploads.ts      the upload queue (no React)
  thumbnail.ts    makes a preview in the browser
  Uploads.tsx     progress list
  DropArea.tsx    drop target
  FileGrid.tsx    grid with search, kind and Load more; used by the page and the picker
  FilePreview.tsx image, icon, or the HEIC note
  FileDetails.tsx details panel with alt text, usage and delete
  FilePicker.tsx  dialog
  MediaPage.tsx   the library
apps/admin/src/fields/MediaInput.tsx      rewritten
apps/admin/src/settings/FileSettings.tsx
apps/admin/src/routes/{media,settings}.tsx, router.ts, components/Shell.tsx
```

---

### Task 1: Recognise files

**Files:**
- Create: `packages/server/src/files/inspect.ts`
- Test: `packages/server/test/files-inspect.test.ts`

**Interfaces:**
- Produces:
  - `type Kind = "image" | "video" | "document" | "other"`
  - `cleanName(original: string): string`
  - `detectType(name: string, head: Uint8Array): string`
  - `imageSize(type: string, head: Uint8Array): { width: number; height: number } | null`
  - `kindOf(type: string): Kind`, `opensInBrowser(type: string): boolean`
  - `HEAD_BYTES = 256 * 1024`, the most that is read to inspect a file

- [ ] **Step 1: Write the failing tests.** Build the image bytes in the test from their headers; don't add binary fixtures.

```ts
test.each([
  ["Team Photo.JPG", "team-photo.jpg"],
  ["Café Menu.PDF", "cafe-menu.pdf"],
  ["報告 2026.pdf", "2026.pdf"],
  ["報告.pdf", "file.pdf"],
  [".env", "env"],
  ["no-extension", "no-extension"],
  ["../../etc/passwd", "etc-passwd"],
  ["_thumb.webp", "thumb.webp"],
  ["", "file"],
  ["archive.tar.gz", "archive.tar.gz"],
])("cleanName(%j) is %j", (original, clean) => expect(cleanName(original)).toBe(clean))
test("cleanName keeps the extension of a long name", () => {
  const name = cleanName(`${"a".repeat(300)}.jpeg`)
  expect(name).toHaveLength(100)
  expect(name.endsWith(".jpeg")).toBe(true)
})
test("detectType trusts bytes over the name", () => {
  expect(detectType("photo.txt", png(2, 3))).toBe("image/png")
  expect(detectType("photo.png", text("<html>"))).toBe("application/octet-stream")
  expect(detectType("logo.svg", text("<svg"))).toBe("image/svg+xml")
  expect(detectType("page.html", text("<html>"))).toBe("text/html")
  expect(detectType("a.exe", text("MZ"))).toBe("application/octet-stream")
  expect(detectType("photo.heic", heic())).toBe("image/heic")
})
test("imageSize reads PNG, JPEG, GIF, WebP (VP8, VP8L, VP8X) and AVIF") // each 300 x 200
test("imageSize swaps width and height for a JPEG with orientation 5 to 8") // 200 x 300
test("imageSize gives null for cut off or damaged bytes") // every prefix of each sample: never throws
test("only listed types open in the browser", () => {
  for (const type of ["image/png", "application/pdf", "video/mp4", "text/plain"]) expect(opensInBrowser(type)).toBe(true)
  for (const type of ["image/svg+xml", "text/html", "image/heic", "application/octet-stream"]) expect(opensInBrowser(type)).toBe(false)
})
```

- [ ] **Step 2:** Run `pnpm vitest run packages/server/test/files-inspect.test.ts`. Expected: FAIL, the module doesn't exist.
- [ ] **Step 3: Implement.** Names: NFKD, drop combining marks, lowercase, turn runs of anything but `a-z0-9.` into `-`, trim `-` and `.` from both ends of the stem. Extensions known by name: svg, html, htm, txt, csv, md, json, xml, zip, gz, doc(x), xls(x), ppt(x), odt, ods, odp, mp4, webm, mov, mp3, wav, ogg, m4a, heic, heif, tif, tiff. PNG, JPEG, GIF, WebP, AVIF and PDF are only accepted by their bytes.
- [ ] **Step 4:** Run the same command. Expected: PASS.
- [ ] **Step 5: Commit** `feat(server): recognise files by their bytes`

---

### Task 2: Storage on disk and S3

**Files:**
- Create: `packages/server/src/files/{storage,disk,s3,sign}.ts`
- Test: `packages/server/test/{files-storage,files-sign}.test.ts`, `packages/server/test/fake-s3.ts`
- Modify: `.github/workflows/ci.yml`

**Interfaces:**
- Produces:

```ts
export type Range = { start: number; end: number } // both included
export interface Storage {
  /** For people: "/srv/files" or `S3, bucket "my-files"`. Never holds a secret. */
  readonly label: string
  put(key: string, body: ReadableStream<Uint8Array>, size: number, type: string): Promise<void>
  /** Null if there is no such file. */
  get(key: string, range?: Range): Promise<ReadableStream<Uint8Array> | null>
  delete(key: string): Promise<void> // no error if it's already gone
  /** Throws an error that says what to fix if files can't be stored. */
  check(): Promise<void>
  close(): Promise<void>
}
export function openStorage(files: string | undefined, databaseUrl: string, env?: NodeJS.ProcessEnv): Storage
export function diskStorage(root: string, options?: { temporary?: boolean }): Storage
export function s3Storage(options: S3Options): Storage
export type S3Options = { bucket: string; prefix: string; region: string; endpoint?: string; accessKeyId: string; secretAccessKey: string; sessionToken?: string }
export function signRequest(input: { method: string; url: URL; headers: Record<string, string>; payloadHash: string; credentials: { accessKeyId: string; secretAccessKey: string; sessionToken?: string }; region: string; service: string; now: Date }): Record<string, string>
```

- [ ] **Step 1: Write the failing signing tests.** Use the four S3 examples in AWS's "Authenticating Requests: Using the Authorization Header (Signature Version 4)" page (GET object, PUT object, GET bucket lifecycle, list objects), copied with their published signatures. GET object:

```ts
expect(headers.authorization).toContain("Signature=f0e8bdb87c964420e857bd35b5d6ed310bd44f0170aba48dd91039c6036bdb41")
```

- [ ] **Step 2: Write the failing storage tests,** one suite run with `describe.each` on disk, on S3 against `fake-s3.ts`, and on a real server when `TEST_S3_URL` is set (`s3://bucket/prefix`, with the `AWS_*` variables):

```ts
test("gives back what was put, whole and in part") // range {2,4} of "abcdef" is "cde"
test("gives null for a missing file, and deleting one is no error")
test("a body that fails halfway rejects and leaves nothing behind") // get is null; on disk the folder holds no files
test("a body that is shorter or longer than its size rejects and leaves nothing behind")
test("check passes when files can be stored")
test("keys with a prefix stay inside it")
```

  Disk only: `check` on a path that is a file rejects with a message naming the path. `temporary` removes its folder on `close`. S3 only: `put` sends `Content-Length` and no `Transfer-Encoding`; a wrong key makes `check` reject with the code S3 gave, and the message has no secret in it.

  `openStorage`: the root is the folder that holds `files/`. Not set with `./data/site.db` gives `./data`; not set with a `postgres://` address gives `./powcket-data`; `:memory:` gives a temporary folder; `s3://bucket/a/b` gives bucket and prefix; `s3://bucket` without `AWS_REGION` and endpoint, or without keys, throws naming the missing variable.

- [ ] **Step 3:** Run `pnpm vitest run packages/server/test/files-storage.test.ts packages/server/test/files-sign.test.ts`. Expected: FAIL, the modules don't exist.
- [ ] **Step 4: Implement.** `fake-s3.ts` is a `node:http` server holding objects in a Map that recomputes each signature with `signRequest` and answers 403 with S3's XML error if it differs. S3 requests use `node:http`/`node:https` so `Content-Length` is certain, with `UNSIGNED-PAYLOAD` as payload hash. Region defaults to `auto` when an endpoint is set. With an endpoint the address is `<endpoint>/<bucket>/<key>`, otherwise `https://<bucket>.s3.<region>.amazonaws.com/<key>`. `check` puts, reads and deletes a small object on both.
- [ ] **Step 5:** Run the same command. Expected: PASS.
- [ ] **Step 6: CI.** Add a job `s3` on ubuntu that starts MinIO with `docker run -d -p 9000:9000 minio/minio server /data`, waits for `/minio/health/live`, creates a bucket with a signed `PUT` through a small script in `packages/server/test/create-bucket.ts`, and runs the storage tests with `TEST_S3_URL`.
- [ ] **Step 7: Commit** `feat(server): store files on disk or in S3`

---

### Task 3: Upload and serve files

**Files:**
- Create: `packages/server/src/files/files.ts`, `packages/server/src/api/files.ts`
- Modify: `packages/server/src/auth/tables.ts`, `api/app.ts`, `server.ts`, `errors.ts`, `packages/server/test/access.ts`
- Test: `packages/server/test/files-api.test.ts`, `packages/server/test/permissions.test.ts`

**Interfaces:**
- Consumes: Tasks 1 and 2; `Actor`, `actorValue`, `namesOf` from `content/actors.ts`.
- Produces:

```ts
export const FILES = "_files"
export type FileRecord = { id: string; name: string; originalName: string; type: string; size: number; width: number | null; height: number | null; alt: string; thumbnail: string | null; createdAt: string; createdBy: UpdatedBy | null }
export type FileQuery = { search?: string; kind?: Kind; limit?: number; offset?: number } // limit 1 to 100, default 40
export interface Files {
  readonly storage: Storage
  readonly maxUpload: number // bytes
  upload(input: { originalName: string; size: number; body: ReadableStream<Uint8Array>; by: Actor }): Promise<FileRecord>
  find(query: FileQuery): Promise<{ files: FileRecord[]; total: number }>
  get(id: string): Promise<FileRecord> // ApiError not_found
  getMany(ids: readonly string[]): Promise<Map<string, FileRecord>>
  setAlt(id: string, alt: string): Promise<FileRecord> // at most 1000 characters
  setThumbnail(id: string, bytes: Uint8Array): Promise<FileRecord>
  remove(id: string): Promise<void>
}
export function createFiles(db: Db, storage: Storage, maxUpload: number): Files
export function fileJson(file: FileRecord, base: string): FileJson // shape under "Decisions this plan adds"
```
  - `AppOptions` gains `files: Files`. `ServerOptions` gains `files?: string` and `maxUpload?: number` (MB). `RunningServer` gains `storage: { label: string; problem: string | null }`.
  - `openContentApp` in `access.ts` opens a temporary disk storage; `ContentApp` gains `files: Files`. `send` accepts `raw?: BodyInit`, sent as is.

- [ ] **Step 1: Write the failing tests.**

```ts
test("an upload is stored, recorded and served byte for byte") // PNG: type, size, width, height, createdBy
test("the answer and the download have the headers from the spec") // each type list, HEAD, ETag and 304
test("SVG, HTML and unknown files download inside a sandbox")
test("ranges: 0-0, 2-, -3 answer 206, a range past the end 416, several ranges the whole file")
test("a wrong name, a wrong id and a deleted file answer 404 with no-store")
test("an upload without Content-Length is refused, and one over the limit answers 413 without storing anything")
test("an empty file is refused with 'The file is empty'")
test("a connection that drops halfway leaves no record and no file") // real server through startServer and node:http, destroy the socket
test("an upload from another origin is refused with a cookie, and works with a token from anywhere")
test("other routes still only take JSON and 5 MB")
test("the list is newest first, with total, search in the original name, kind, limit and offset") // % and _ in search are plain characters
test("alt text can be changed and cleared, and text over 1000 characters is refused")
test("a preview must be a WebP or PNG of at most 500 kB, and replaces the earlier one")
test("a server whose storage check fails still starts and reports the problem")
```
  Add the five `/api/files` routes to the table in `permissions.test.ts`.

- [ ] **Step 2:** Run `pnpm vitest run packages/server/test/files-api.test.ts packages/server/test/permissions.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.** `_files` is created in `createAuthTables`, with the columns in the spec (`thumbnail` nullable, `size`, `width`, `height` as `integer`). New error code `length_required: 411`. In `app.ts`, the JSON rule and body limit skip `POST /api/files` and `PUT /api/files/:id/thumbnail`; `checkOrigin` doesn't. `upload` reads up to `HEAD_BYTES`, inspects them, then streams those bytes and the rest to storage while counting. `/files/*` is added before `addAdminRoutes`. `startServer` runs `storage.check()` without letting it stop the start, and closes the storage in `close`.
- [ ] **Step 4:** Run the same command, then `pnpm check`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(server): upload, list and serve files`

---

### Task 4: Files in content and the SDK

**Files:**
- Create: `packages/server/src/files/usage.ts`
- Modify: `packages/server/src/content/{links,include,store}.ts`, `api/{content,files}.ts`, `errors.ts`, `packages/schema/src/infer.ts`, `packages/schema/src/index.ts`, `packages/sdk/src/index.ts`
- Test: `packages/server/test/{files-content,include,store}.test.ts`, `packages/schema/test/infer.test-d.ts`, `packages/sdk/test/client.test-d.ts`

**Interfaces:**
- Consumes: `Files`, `FileRecord`, `FILES`.
- Produces:

```ts
// @powcket/schema, also exported from @powcket/sdk
export type MediaFile = { id: string; url: string; name: string; type: string; size: number; width: number | null; height: number | null; alt: string }
// store.ts
export type ReadOptions = { filesBase?: string } // "" when left out
find(entity: string, query: unknown, options?: ReadOptions): Promise<EntryJson[]>
getSingleton(name: string, query: unknown, options?: ReadOptions): Promise<EntryJson | null>
// usage.ts
export type Usage = { entity: string; kind: "collection" | "singleton"; id: string; title: string | null; published: boolean }
export function findUsage(db: Db, schema: ParsedSchema, id: string): Promise<Usage[]>
```
  - `GET /api/files/:id` also has `usage`. `DELETE` answers `409 in_use` with `usage` in the error's extra unless `?force=true`.

- [ ] **Step 1: Write the failing tests.**

```ts
test("a media field refuses a file that doesn't exist, in entries and in blocks") // paths "cover" and "body.0.image"
test("an entry that already holds a missing file can still be changed")
test("include fills media in entries, nested relations and blocks, with url from filesBase")
test("include gives null for a deleted file, and { id } stays without include")
test("content answers never have createdBy or the preview of a file")
test("included files count towards the 20,000 limit")
test("usage lists entries, singletons and blocks, as draft and published, each once")
test("an entry whose draft dropped the file but whose published version has it is listed as published")
test("deleting a used file answers in_use with the usage, and force deletes it")
```
  Types:
```ts
expectTypeOf(post.cover).toEqualTypeOf<MediaFile | null>() // include: { cover: true }, also when required
expectTypeOf(withoutInclude.cover).toEqualTypeOf<Ref | null>()
// blocks with include: { body: true }: hero.image is MediaFile | null
// @ts-expect-error: url doesn't exist without include
withoutInclude.cover?.url
```
  Existing tests that use `"m1"` as a file insert a `_files` row with that id first. Add `insertFile(db: Db, id: string): Promise<void>` to `fixtures.ts` for this.

- [ ] **Step 2:** Run `pnpm vitest run packages/server packages/schema packages/sdk` and `pnpm typecheck`. Expected: FAIL in the new tests.
- [ ] **Step 3: Implement.** `referencesIn` in `links.ts` also collects media, with `FILES` as target, so `knownTargets` works unchanged; `findMissingTargets` looks in `_files` without a stage and says `there is no file "<id>"`. `include.ts` handles media slots next to relation slots. Usage uses `=` on media columns and `like '%"<id>"%'` on blocks columns, then confirms by parsing the blocks, so a match in a text field doesn't count. `title` is the first text field that has a value.
- [ ] **Step 4:** Run the same commands. Expected: PASS.
- [ ] **Step 5: Commit** `feat: return file details through include`

---

### Task 5: Files domain, options and command line

**Files:**
- Create: `packages/server/src/files/domain.ts`
- Modify: `packages/server/src/{cli,server,errors}.ts`, `cli/{dev,start}.ts`, `api/{app,content,files}.ts`
- Test: `packages/server/test/files-domain.test.ts`, `packages/server/test/{cli,dev,permissions}.test.ts`

**Interfaces:**
- Produces:

```ts
export function instanceId(db: Db): Promise<string> // made once, the same for every copy
export function readFilesUrl(db: Db): Promise<string | null>
export function saveFilesUrl(db: Db, url: string | null): Promise<void>
export function parseFilesUrl(text: string): string // an origin; throws ApiError invalid with path "url"
export function filesBase(input: { filesUrl: string | null; publicUrl: string | undefined; requestUrl: string }): string
export function checkDomain(url: string, id: string): Promise<boolean>
```
  - `GET /api/settings/files` gives `{ url: string | null, defaultUrl: string, storage: { label: string, problem: string | null } }`. `PUT` takes `{ url: string | null, force?: boolean }`, gives the same, and answers `409 unreachable_domain` when the check fails without `force`.
  - `GET /files/check` gives the instance id as plain text with `no-store`.
  - `Settings` gains `files: string | undefined` and `maxUpload: number | undefined`.

- [ ] **Step 1: Write the failing tests.**

```ts
test("addresses use the files domain, then the public url, then the request") // three cases through a real include
test("a files domain equal to the public url, or to the address of the request that sets it, is refused")
test("a stored files domain that equals the public url is ignored") // the admin still opens
test("https is required except for localhost, 127.0.0.1 and [::1], and a path is refused")
test("on the files domain only /files/ answers") // /, /admin, /api/health, /api/auth/login: 404
test("the domain is checked: right id, wrong id, redirect, no answer in time") // local node:http servers; the timeout is a parameter in the test
test("force saves a domain that can't be checked, and null removes it")
test("two servers on one database see a new domain at once")
```
  CLI: `--files` and `--max-upload` with `POWCKET_FILES` and `POWCKET_MAX_UPLOAD` (a whole number from 1 to 5000, otherwise a usage error); `dev` and `start` print `  Files     <label>`; a storage problem is printed to stderr as `Files can't be stored: <problem>` and the server runs. Add both `/api/settings/files` routes to the permissions table as `manage`.

- [ ] **Step 2:** Run `pnpm vitest run packages/server/test/files-domain.test.ts packages/server/test/cli.test.ts packages/server/test/dev.test.ts packages/server/test/permissions.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.** The host rule is the first middleware in `createApp` and compares the request's `Host` with the stored domain. It reads the setting from the database on each request that isn't for `/files/` and whose host differs from `publicUrl`'s, so ordinary requests cost nothing extra when `--public-url` is set. `checkDomain` uses `fetch` with `redirect: "error"` and a 5 second timeout, reads at most 100 bytes, and returns only whether they match.
- [ ] **Step 4:** Run the same command, then `pnpm check`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(server): serve files from their own domain`

---

### Task 6: Upload queue in the admin

**Files:**
- Create: `apps/admin/src/api/files.ts`, `apps/admin/src/media/{uploads,thumbnail}.ts`, `apps/admin/src/media/{Uploads,DropArea}.tsx`
- Modify: `apps/admin/vite.config.ts` (proxy `/files` too)
- Test: `apps/admin/test/{uploads.test.ts,uploads-view.test.tsx}`

**Interfaces:**
- Produces:

```ts
// api/files.ts
export type MediaItem = { id: string; url: string; path: string; thumbnailPath: string | null; name: string; type: string; kind: Kind; size: number; width: number | null; height: number | null; alt: string; createdAt: string; createdBy: UpdatedBy | null }
export type Usage = { entity: string; kind: "collection" | "singleton"; id: string; title: string | null; published: boolean }
export function findFiles(query: { search?: string; kind?: Kind; limit: number; offset: number }): Promise<{ files: MediaItem[]; total: number }>
export function getFile(id: string): Promise<MediaItem & { usage: Usage[] }>
export function setAlt(id: string, alt: string): Promise<MediaItem>
export function deleteFile(id: string, force: boolean): Promise<null>
export function sendFile(file: File, options: { signal: AbortSignal; onProgress(share: number): void }): Promise<MediaItem>
export function sendThumbnail(id: string, image: Blob): Promise<MediaItem>
// media/uploads.ts
export type Upload = { key: string; name: string; state: "waiting" | "sending" | "failed"; progress: number; error: string | null }
export interface UploadQueue {
  add(files: readonly File[]): Promise<MediaItem>[] // in order; each settles when that file does
  retry(key: string): void
  dismiss(key: string): void // cancels one that is sending; its promise rejects
  getSnapshot(): readonly Upload[]
  subscribe(listener: () => void): () => void
}
export function createUploadQueue(send?: typeof sendFile, preview?: (file: File) => Promise<Blob | null>): UploadQueue
// media/thumbnail.ts
export function makeThumbnail(file: File): Promise<Blob | null> // null if the browser can't read it
```
  - `<Uploads queue={queue} />`, and `<DropArea onFiles={(files: File[]) => void} label={string}>` around its children.

- [ ] **Step 1: Write the failing tests.**

```ts
test("sends three at a time, in order")
test("reports progress, and removes an upload from the list when it's done")
test("a failed upload keeps its place and its error, and retry settles the same promise")
test("a file over the limit shows the server's message") // "The file is larger than 50 MB"
test("a preview that fails doesn't fail the upload")
test("cancelling stops the request")
test("the list names each file and its progress, and announces only when one finishes or fails")
test("dropping text or a folder does nothing, and dropping files passes them on")
```
- [ ] **Step 2:** Run `pnpm vitest run apps/admin/test/uploads.test.ts apps/admin/test/uploads-view.test.tsx`. Expected: FAIL.
- [ ] **Step 3: Implement.** `sendFile` uses `XMLHttpRequest`, and turns answers into `ApiFailure` the way `api()` does, including the 401 claims; move that part of `client.ts` into `readAnswer(status: number, text: string): unknown` and use it in both. `makeThumbnail` uses `createImageBitmap` and a canvas, at most 400 pixels on the longest side, as WebP, or PNG where the browser can't write WebP.
- [ ] **Step 4:** Run the same command. Expected: PASS.
- [ ] **Step 5: Commit** `feat(admin): queue uploads with progress`

---

### Task 7: Media library

**Files:**
- Create: `apps/admin/src/media/{FileGrid,FilePreview,FileDetails,MediaPage}.tsx`, `apps/admin/src/routes/media.tsx`
- Modify: `apps/admin/src/router.ts`, `apps/admin/src/components/Shell.tsx`
- Test: `apps/admin/test/{media.test.tsx,shell.test.tsx}`

**Interfaces:**
- Consumes: Task 6.
- Produces:
  - `<FileGrid search kind onSearch onKind selectedId onSelect />`, where `onSelect(file: MediaItem)`; 40 files a page under the query key `["files", { search, kind }]`
  - `<FilePreview file size="grid" | "field" | "large" />`
  - `describeFile(file: MediaItem): string`, such as "JPEG, 2.1 MB, 3000 × 2000"
  - Route `/media` with search `{ search?: string; kind?: Kind; file?: string }`, lazy like the settings screens

- [ ] **Step 1: Write the failing tests.**

```ts
test("the sidebar links to Media for owners and editors") // replaces the "Soon" test
test("shows files with name and preview, the total, and loads more")
test("search and kind go in the address, and a file in the address opens its details")
test("uploads from the button and by drop appear first in the grid")
test("arrow keys, Home and End move in the grid, and Enter selects")
test("alt text saves on leaving the field, says Saved, and keeps the text if saving fails")
test("Copy link copies the url, and says so")
test("deleting an unused file asks first")
test("deleting a used file lists the entries with links, and says entries will be left without it")
test("a HEIC image shows 'Most browsers can't show this image. Convert it to JPEG first.' and no <img>")
test("a large image without a preview shows an icon") // 1 MB or more
test("an empty library, and a search without results, say different things")
```
- [ ] **Step 2:** Run `pnpm vitest run apps/admin/test/media.test.tsx apps/admin/test/shell.test.tsx`. Expected: FAIL.
- [ ] **Step 3: Implement** to the sketch in the spec. Delete confirmation for a used file: "{n} entries use this file. They will be left without it, also on your website. Visitors may still see saved copies for a while." with the button "Delete file". The grid is a `listbox` with roving focus. If someone starts using the file in between, the server's `in_use` answer reopens the dialog with the new list.
- [ ] **Step 4:** Run the same command. Expected: PASS.
- [ ] **Step 5: Commit** `feat(admin): add the media library`

---

### Task 8: Media field and picker

**Files:**
- Create: `apps/admin/src/media/FilePicker.tsx`
- Modify: `apps/admin/src/fields/MediaInput.tsx`, `apps/admin/src/editor/useEntryEditor.ts`, `apps/admin/src/routes/editor.tsx`
- Test: `apps/admin/test/{media-input,editor,fields,blocks}.test.tsx`

**Interfaces:**
- Consumes: Tasks 6 and 7.
- Produces: `<FilePicker selectedId={string | null} onPick={(file: MediaItem) => void} onClose={() => void} />`; `pendingUploads(): number` and `trackUpload(promise: Promise<unknown>): void` in `media/uploads.ts`.

- [ ] **Step 1: Write the failing tests.**

```ts
test("an empty field offers Choose a file and Upload, and takes a dropped file")
test("a filled field shows preview, name and details, with Replace and Remove")
test("a deleted file says 'This file was deleted.' with Replace and Remove")
test("an image without alt text says so and links to the file in the library")
test("the picker chooses with mouse and keyboard, closes, and returns focus to the field")
test("a file uploaded in the picker is chosen straight away")
test("the field changes only when the upload is done, and typing elsewhere keeps saving")
test("an upload that finishes after the field was filled another way doesn't replace it")
test("when the session ends during an upload, the field shows Retry and the typed title is kept")
test("leaving the entry or closing the tab during an upload warns first")
test("works inside a block, also after the block was moved during the upload")
```
- [ ] **Step 2:** Run `pnpm vitest run apps/admin/test/media-input.test.tsx apps/admin/test/editor.test.tsx apps/admin/test/fields.test.tsx apps/admin/test/blocks.test.tsx`. Expected: FAIL. The two old tests of "No file yet. The media library arrives in a later update." are replaced.
- [ ] **Step 3: Implement.** The field reads its file with `getFile` under `["file", id]`; a pick or upload fills that cache first, so nothing flashes. Leaving is guarded where unsaved changes already are: the `beforeunload` listener in `useEntryEditor.ts`, `useBlocker` in `routes/editor.tsx`, and `onBeforeLogout`. Dialog text: "A file is still uploading. If you leave now, it won't be added to this entry." Only the picker and library are lazy chunks; the field isn't.
- [ ] **Step 4:** Run the same command. Expected: PASS.
- [ ] **Step 5: Commit** `feat(admin): choose and upload files in entries`

---

### Task 9: Files settings

**Files:**
- Create: `apps/admin/src/settings/FileSettings.tsx`
- Modify: `apps/admin/src/api/settings.ts`, `apps/admin/src/routes/settings.tsx`
- Test: `apps/admin/test/file-settings.test.tsx`

**Interfaces:**
- Consumes: `GET` and `PUT /api/settings/files` from Task 5.
- Produces: `filesSettingsQuery` and `saveFilesUrl(input: { url: string | null; force?: boolean })`; route `/settings/files`, owners only, linked as "Files" after Tokens.

- [ ] **Step 1: Write the failing tests.**

```ts
test("shows the domain, the default address and where files are stored")
test("Check and save saves, and says the new address is in use")
test("a domain that can't be checked offers Save anyway, which sends force")
test("changing the text after a failed check takes Save anyway away")
test("an empty field saves null")
test("a storage problem is shown")
test("editors are sent away")
```
- [ ] **Step 2:** Run `pnpm vitest run apps/admin/test/file-settings.test.tsx`. Expected: FAIL.
- [ ] **Step 3: Implement** with these strings:
  - Hint: "Point this domain at powcket, or at a CDN in front of it, before you save. Leave it empty to use {defaultUrl}."
  - Failed check: "powcket didn't answer at this address. Check the domain's DNS and proxy. Some networks don't let a server reach its own public address, so this can also happen when the domain works."
  - Saved: "Saved. New links use {url}. Old links keep working as long as their domain points to powcket. Rebuild static websites to use the new address."
- [ ] **Step 4:** Run the same command. Expected: PASS.
- [ ] **Step 5: Commit** `feat(admin): change the files domain in settings`

---

### Task 10: End to end, measurements and docs

**Files:**
- Create: `apps/admin/e2e/media.spec.ts`
- Modify: `apps/admin/e2e/{powcket.schema.ts,a11y.spec.ts,global-setup.ts}`, `README.md`, `docs/measurements.md`, `docs/superpowers/specs/2026-12-12-powcket-v1-design.md`

- [ ] **Step 1: Write the browser tests.** Add `cover` (media) to `news` and `image` (media) to `hero` in the e2e schema. Sample images are made in the test.
  1. Upload by button and by drop in the library, write alt text, find the file by name.
  2. Choose it in a News entry and upload another inside a Hero block, publish both, read them through the API with `include`, and open the `url`.
  3. Delete the used file after the warning. The entry says it was deleted.
  4. Set the files domain to `http://localhost:4455` while the admin runs on `http://127.0.0.1:4455`. New addresses use it, and `/admin` there answers 404. Remove it again at the end.
  5. Keyboard only: open the picker, choose a file, remove it.
- [ ] **Step 2: Accessibility.** Add the library (empty, filled, details open), the picker, a filled field and Files settings to `a11y.spec.ts`, in both themes, with screenshots of the library and the picker.
- [ ] **Step 3:** Run `pnpm --filter admin e2e`. Expected: PASS. Look at the new screenshots. Fix a problem by first adding a failing test to the task that owns it.
- [ ] **Step 4: Measure** with the method in `docs/measurements.md`: idle memory and start time; memory during and after a 50 MB upload and download, on disk and on the fake S3; and the size of the new chunks. Expected: the 50 MB transfers raise memory by less than 25 MB.
- [ ] **Step 5: Document** what the spec lists under "Documentation". In the v1 spec, add the `_files` routes to the permission table and `include` for media under "API and SDK".
- [ ] **Step 6:** Run `pnpm build`, `pnpm check` and `node examples/quickstart/main.ts`. Expected: PASS.
- [ ] **Step 7: Commit** `docs: describe media`

## Left for later milestones

- Live preview and webhooks (7). Webhooks don't cover files.
- `<Blocks>` and the example site's images (8)
- Checking against a real S3 or R2 bucket, which needs an account
- Not in v1: resizing, private files, folders, several files in one field, images in rich text, uploading through the SDK
