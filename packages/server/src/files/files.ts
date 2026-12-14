import type { UpdatedBy } from "@powcket/schema"
import { isStorableText, type Issue } from "@powcket/schema/validate"
import { sql } from "kysely"
import { FILES } from "../auth/tables.ts"
import { actorValue, namesOf, type Actor } from "../content/actors.ts"
import { inBatches } from "../content/links.ts"
import { escapeLike } from "../content/where.ts"
import type { Db } from "../db/open.ts"
import { ApiError } from "../errors.ts"
import type { Recorder } from "../webhooks/events.ts"
import { cleanName, detectType, HEAD_BYTES, imageSize, kindOf, KINDS, type Kind } from "./inspect.ts"
import type { Storage } from "./storage.ts"

/** The most bytes a preview can have. */
export const MAX_THUMBNAIL = 500 * 1024
const MAX_NAME = 255
const MAX_ALT = 1000
const MAX_LIMIT = 100

export type FileRecord = {
  id: string
  /** As in its address. */
  name: string
  /** As it was uploaded. */
  originalName: string
  type: string
  kind: Kind
  size: number
  width: number | null
  height: number | null
  alt: string
  /** The name of its preview for the admin, next to the file. */
  thumbnail: string | null
  createdAt: string
  /** Null if that account or token was removed. */
  createdBy: UpdatedBy | null
}
export type FileQuery = { search?: string | undefined; kind?: Kind | undefined; limit?: number | undefined; offset?: number | undefined }

export interface Files {
  readonly storage: Storage
  /** The most bytes a file can have. */
  readonly maxUpload: number
  /** Stores a file while it comes in, then records it. */
  upload(input: { originalName: string; size: number; body: ReadableStream<Uint8Array> | null; by: Actor }): Promise<FileRecord>
  /** Newest first. */
  find(query: FileQuery): Promise<{ files: FileRecord[]; total: number }>
  get(id: string): Promise<FileRecord>
  /** Files that don't exist are left out. */
  getMany(ids: readonly string[]): Promise<Map<string, FileRecord>>
  /** `isLive` says that published content uses the file. */
  setAlt(id: string, alt: unknown, options?: { isLive?: boolean }): Promise<FileRecord>
  setThumbnail(id: string, bytes: Uint8Array): Promise<FileRecord>
  remove(id: string, options?: { isLive?: boolean }): Promise<void>
}

/** Where a file is kept, which is also its address. */
export const keyOf = (file: Pick<FileRecord, "id">, name: string): string => `files/${file.id}/${name}`

/** `record` hears of changes to files that published content uses. */
export function createFiles(db: Db, storage: Storage, maxUpload: number, { record }: { record?: Recorder } = {}): Files {
  const { kysely } = db

  async function withNames(rows: any[]): Promise<FileRecord[]> {
    const names = await namesOf(kysely, rows.map((row) => row.createdBy))
    return rows.map((row) => ({
      ...row,
      size: Number(row.size), // Postgres returns large numbers as text
      createdBy: names.get(row.createdBy) ?? null,
    }))
  }

  const files: Files = {
    storage,
    maxUpload,

    async upload({ originalName, size, body, by }) {
      if (!isStorableText(originalName) || originalName === "" || originalName.length > MAX_NAME)
        throw invalid("name", `must be a file name of at most ${MAX_NAME} characters`)
      if (size > maxUpload) throw new ApiError("too_large", `The file is larger than ${maxUpload / 1024 / 1024} MB`)
      if (size === 0 || !body) throw invalid("file", "is empty", "The file is empty")

      const id = crypto.randomUUID()
      const name = cleanName(originalName)
      const key = keyOf({ id }, name)
      let type: string
      let head: Uint8Array
      let broken = false
      try {
        const peeked = await peek(body, () => (broken = true))
        head = peeked.head
        type = detectType(originalName, head)
        await storage.put(key, peeked.whole, size, type)
      } catch (error) {
        if (broken) throw new ApiError("bad_query", "The upload stopped before the whole file was sent")
        console.error("Couldn't store a file:", (error as Error).message)
        throw new ApiError("storage_failed", "The file couldn't be stored. Whoever runs this server can find the reason in its log.")
      }

      const picture = imageSize(type, head)
      const row = {
        id,
        name,
        originalName,
        type,
        kind: kindOf(type),
        size,
        width: picture?.width ?? null,
        height: picture?.height ?? null,
        alt: "",
        thumbnail: null,
        createdAt: new Date().toISOString(),
        createdBy: actorValue(by),
      }
      try {
        await kysely.insertInto(FILES).values(row).execute()
      } catch (error) {
        await storage.delete(key).catch(() => {})
        throw error
      }
      return (await withNames([row]))[0]!
    },

    async find({ search, kind, limit = 40, offset = 0 }) {
      let matching = kysely.selectFrom(FILES)
      if (search) matching = matching.where(sql<boolean>`lower(${sql.ref("originalName")}) like ${`%${escapeLike(search)}%`} escape '\\'`)
      if (kind) matching = matching.where("kind", "=", kind)
      const rows = await matching.selectAll().orderBy("createdAt", "desc").orderBy("id").limit(limit).offset(offset).execute()
      const { count } = await matching.select((eb) => eb.fn.countAll().as("count")).executeTakeFirstOrThrow()
      return { files: await withNames(rows), total: Number(count) }
    },

    async get(id) {
      const file = (await files.getMany([id])).get(id)
      if (!file) throw new ApiError("not_found", "There is no file with this id")
      return file
    },

    async getMany(ids) {
      const found = new Map<string, FileRecord>()
      for (const batch of inBatches(ids))
        for (const file of await withNames(await kysely.selectFrom(FILES).selectAll().where("id", "in", batch).execute()))
          found.set(file.id, file)
      return found
    },

    async setAlt(id, alt, { isLive = false } = {}) {
      if (!isStorableText(alt) || alt.length > MAX_ALT) throw invalid("alt", `must be text of at most ${MAX_ALT} characters`)
      await kysely.transaction().execute(async (trx) => {
        // Says whether there was a change, also when two people save the same text.
        const { numUpdatedRows } = await trx.updateTable(FILES).set({ alt }).where("id", "=", id).where("alt", "!=", alt).executeTakeFirst()
        if (isLive && numUpdatedRows > 0n) await record?.(trx, { event: "file.updated", file: { id } })
      })
      return files.get(id)
    },

    async setThumbnail(id, bytes) {
      const file = await files.get(id)
      const type = detectType("", bytes)
      if (type !== "image/webp" && type !== "image/png") throw invalid("file", "must be a WebP or PNG image")
      const thumbnail = type === "image/png" ? "_thumb.png" : "_thumb.webp"
      await storage.put(keyOf(file, thumbnail), new Blob([bytes as Uint8Array<ArrayBuffer>]).stream(), bytes.byteLength, type)
      await kysely.updateTable(FILES).set({ thumbnail }).where("id", "=", id).execute()
      if (file.thumbnail && file.thumbnail !== thumbnail) await storage.delete(keyOf(file, file.thumbnail))
      return files.get(id)
    },

    async remove(id, { isLive = false } = {}) {
      const file = await files.get(id)
      await kysely.transaction().execute(async (trx) => {
        const { numDeletedRows } = await trx.deleteFrom(FILES).where("id", "=", id).executeTakeFirst()
        if (isLive && numDeletedRows > 0n) await record?.(trx, { event: "file.deleted", file: { id } })
      })
      // Nothing points to the bytes any more, so failing to remove them only wastes space.
      for (const name of [file.name, file.thumbnail])
        if (name) await storage.delete(keyOf(file, name)).catch((error) => console.error(`Couldn't remove ${keyOf(file, name)}:`, error.message))
    },
  }
  return files
}

/** Reads the query of a list. Anything unknown is refused, so a typo doesn't show every file. */
export function readFileQuery(input: Record<string, string | undefined>): FileQuery {
  const issues: Issue[] = []
  const number = (name: string, min: number, max: number) => {
    const text = input[name]
    if (text === undefined) return undefined
    const value = /^\d{1,9}$/.test(text) ? Number(text) : -1
    if (value < min || value > max) issues.push({ path: name, message: `must be a whole number from ${min} to ${max}` })
    return value
  }
  for (const name of Object.keys(input))
    if (!["search", "kind", "limit", "offset"].includes(name)) issues.push({ path: name, message: "is not a known option" })
  const kind = KINDS.find((kind) => kind === input.kind)
  if (input.kind !== undefined && !kind) issues.push({ path: "kind", message: `must be one of: ${KINDS.join(", ")}` })
  if (input.search !== undefined && !isStorableText(input.search)) issues.push({ path: "search", message: "must be text" })
  const query = { search: input.search, kind, limit: number("limit", 1, MAX_LIMIT), offset: number("offset", 0, 999_999_999) }
  if (issues.length > 0) throw new ApiError("bad_query", issues.map(({ path, message }) => `"${path}" ${message}`).join("; "), issues)
  return query
}

/** Reads the first bytes of a stream, and gives them back together with a stream of everything. */
async function peek(body: ReadableStream<Uint8Array>, onBroken: () => void) {
  const reader = body.getReader()
  const read = async () => {
    try {
      return await reader.read()
    } catch (error) {
      onBroken()
      throw error
    }
  }
  const chunks: Uint8Array[] = []
  for (let length = 0; length < HEAD_BYTES; ) {
    const { done, value } = await read()
    if (done) break
    chunks.push(value)
    length += value.byteLength
  }
  const head = new Uint8Array(Buffer.concat(chunks).subarray(0, HEAD_BYTES))
  const whole = new ReadableStream<Uint8Array>(
    {
      async pull(controller) {
        const first = chunks.shift()
        if (first) return controller.enqueue(first)
        const { done, value } = await read()
        if (done) controller.close()
        else controller.enqueue(value)
      },
      cancel: (reason) => reader.cancel(reason),
    },
    { highWaterMark: 0 },
  )
  return { head, whole }
}

function invalid(path: string, message: string, text = `"${path}" ${message}`): ApiError {
  return new ApiError("invalid", text, [{ path, message }])
}
