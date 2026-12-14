import type { Context, Hono } from "hono"
import type { Db } from "../db/open.ts"
import { checkDomain, hostOf, instanceId, parseFilesUrl, readFilesUrl, saveFilesUrl, wrongUrl } from "../files/domain.ts"
import { keyOf, readFileQuery, type FileRecord, type Files } from "../files/files.ts"
import { opensInBrowser } from "../files/inspect.ts"
import type { Usage } from "../files/usage.ts"
import { storageProblem, type Range } from "../files/storage.ts"
import { ApiError } from "../errors.ts"
import { actorOf, bodyOf, idOf, type AddRoute, type Env } from "./access.ts"

/** Requests whose body is a file instead of JSON. */
export const takesFile = (method: string, path: string): "upload" | "thumbnail" | null =>
  method === "POST" && path === "/api/files" ? "upload" : method === "PUT" && /^\/api\/files\/[^/]+\/thumbnail$/.test(path) ? "thumbnail" : null

/** Any website may show files, and no browser may guess what they are. */
const SHARED = { "X-Content-Type-Options": "nosniff", "Access-Control-Allow-Origin": "*", "Cross-Origin-Resource-Policy": "cross-origin" }

export type FileRouteOptions = {
  files: Files
  /** What goes in front of the addresses of files in an answer. */
  baseOf(c: Context<Env>): string | Promise<string>
  /** The entries that use a file. */
  usageOf(id: string): Promise<Usage[]>
}

export function addFileRoutes(app: Hono<Env>, route: AddRoute, { files, baseOf, usageOf }: FileRouteOptions): void {
  const answer = async (c: Context<Env>, file: FileRecord, status: 200 | 201 = 200) => c.json({ data: fileJson(file, await baseOf(c)) }, status)

  const isLive = async (id: string) => (await usageOf(id)).some(({ published }) => published)

  route("GET", "/api/files", "drafts", async (c) => {
    const { files: found, total } = await files.find(readFileQuery(c.req.query()))
    const base = await baseOf(c)
    return c.json({ data: { files: found.map((file) => fileJson(file, base)), total, maxUpload: files.maxUpload } })
  })
  route("GET", "/api/files/:id", "drafts", async (c) => {
    const file = await files.get(idOf(c, "file"))
    return c.json({ data: { ...fileJson(file, await baseOf(c)), usage: await usageOf(file.id) } })
  })
  route("POST", "/api/files", "write", async (c) => {
    const length = c.req.header("content-length")
    if (length === undefined || !/^\d+$/.test(length)) throw new ApiError("length_required", "Send the size of the file as Content-Length")
    const file = await files.upload({ originalName: c.req.query("name") ?? "", size: Number(length), body: c.req.raw.body, by: actorOf(c) })
    return answer(c, file, 201)
  })
  route("PATCH", "/api/files/:id", "write", async (c) => {
    const change = (await bodyOf(c)) as Record<string, unknown> | null
    const id = idOf(c, "file")
    if (typeof change !== "object" || change === null || Object.keys(change).join() !== "alt")
      throw new ApiError("invalid", 'Send an object with only "alt"', [{ path: "alt", message: "is the only thing that can be changed" }])
    return answer(c, await files.setAlt(id, change.alt, { isLive: await isLive(id) }))
  })
  route("PUT", "/api/files/:id/thumbnail", "write", async (c) =>
    answer(c, await files.setThumbnail(idOf(c, "file"), new Uint8Array(await c.req.arrayBuffer()))),
  )
  route("DELETE", "/api/files/:id", "write", async (c) => {
    const { id } = await files.get(idOf(c, "file"))
    const usage = await usageOf(id)
    if (usage.length > 0 && c.req.query("force") !== "true") throw new ApiError("in_use", "This file is used in content. Add ?force=true to delete it anyway.", [], { usage })
    await files.remove(id, { isLive: usage.some(({ published }) => published) })
    return c.json({ data: null })
  })

  // GET also answers HEAD. Everyone who knows the address may open it.
  app.get("/files/*", (c) => serve(c, files))
}

/** The domain that files are served from, which owners choose in the admin. */
export function addFileSettings(
  app: Hono<Env>,
  route: AddRoute,
  { db, files, publicUrl }: { db: Db; files: Files; publicUrl: string | undefined },
): void {
  const answer = async (c: Context<Env>) =>
    c.json({
      data: {
        url: await readFilesUrl(db),
        defaultUrl: publicUrl ?? new URL(c.req.url).origin,
        storage: { label: files.storage.label, problem: await storageProblem(files.storage) },
      },
    })

  route("GET", "/api/settings/files", "manage", answer)
  route("PUT", "/api/settings/files", "manage", async (c) => {
    const { url: input, force = false, ...rest } = ((await bodyOf(c)) ?? {}) as Record<string, unknown>
    if (Object.keys(rest).length > 0 || typeof force !== "boolean")
      throw new ApiError("invalid", 'Send an object with "url", and "force" if it should be saved without a check')
    const url = input === null ? null : parseFilesUrl(input)
    if (url !== null) {
      // The admin isn't served on the files domain, so this would lock everyone out.
      if ([c.req.url, ...(publicUrl === undefined ? [] : [publicUrl])].some((own) => hostOf(own) === hostOf(url)))
        throw wrongUrl("is the address of the admin. Leave it empty to serve files from there")
      if (!force && !(await checkDomain(url, await instanceId(db))))
        throw new ApiError("unreachable_domain", "powcket didn't answer at this address")
    }
    await saveFilesUrl(db, url)
    return answer(c)
  })

  // Before the files themselves, whose ids never look like this.
  app.get("/files/check", async (c) => c.text(await instanceId(db), 200, { ...SHARED, "Cache-Control": "no-store" }))
}

/** A file as the API gives it. `path` is its address on this server, whatever the files domain is. */
export function fileJson(file: FileRecord, base: string) {
  const { id, name, originalName, type, kind, size, width, height, alt, thumbnail, createdAt, createdBy } = file
  const path = `/${keyOf(file, name)}`
  const thumbnailPath = thumbnail && `/${keyOf(file, thumbnail)}`
  return { id, url: base + path, path, thumbnailPath, name: originalName, type, kind, size, width, height, alt, createdAt, createdBy }
}

async function serve(c: Context<Env>, files: Files): Promise<Response> {
  const missing = () => c.text("Not found\n", 404, { ...SHARED, "Cache-Control": "no-store" })
  const [, id, name] = /^\/files\/([0-9a-f-]{36})\/([^/%]+)$/.exec(c.req.path) ?? []
  const file = id === undefined ? undefined : (await files.getMany([id])).get(id)
  if (!file || (name !== file.name && name !== file.thumbnail)) return missing()

  const isFile = name === file.name
  const type = isFile ? file.type : name.endsWith(".png") ? "image/png" : "image/webp"
  const etag = `"${file.id}${isFile ? "" : "-preview"}"`
  const headers: Record<string, string> = {
    ...SHARED,
    "Content-Type": type.startsWith("text/") && opensInBrowser(type) ? `${type}; charset=utf-8` : type,
    "Cache-Control": "public, max-age=31536000, immutable", // what is in a file never changes
    ETag: etag,
  }
  if (!opensInBrowser(type)) {
    const encoded = encodeURIComponent(file.originalName).replace(/['()*]/g, (letter) => `%${letter.charCodeAt(0).toString(16).toUpperCase()}`)
    headers["Content-Disposition"] = `attachment; filename="${file.name}"; filename*=UTF-8''${encoded}`
    headers["Content-Security-Policy"] = "default-src 'none'; sandbox"
  }
  const known = c.req.header("if-none-match")?.split(",").map((tag) => tag.trim().replace(/^W\//, ""))
  if (known?.some((tag) => tag === etag || tag === "*")) return c.body(null, 304, headers)

  let range: Range | null = null
  if (isFile) {
    headers["Accept-Ranges"] = "bytes"
    headers["Content-Length"] = String(file.size)
    const condition = c.req.header("if-range")
    const asked = condition === undefined || condition === etag ? readRange(c.req.header("range"), file.size) : null
    if (asked === "past the end")
      return c.body(null, 416, { ...SHARED, "Cache-Control": "no-store", "Content-Range": `bytes */${file.size}` })
    range = asked
    if (range) {
      headers["Content-Length"] = String(range.end - range.start + 1)
      headers["Content-Range"] = `bytes ${range.start}-${range.end}/${file.size}`
    }
  }
  const status = range ? 206 : 200
  if (c.req.method === "HEAD") return c.body(null, status, headers)
  const stream = await files.storage.get(keyOf(file, name), range ?? undefined)
  return stream ? c.body(stream, status, headers) : missing()
}

/** The one part that was asked for. Null stands for the whole file, also when several parts or nonsense was asked for. */
function readRange(header: string | undefined, size: number): Range | "past the end" | null {
  const [, from, to] = /^bytes=(\d*)-(\d*)$/.exec(header ?? "") ?? []
  if (from === undefined || to === undefined || (from === "" && to === "")) return null
  if (from === "") return Number(to) === 0 ? "past the end" : { start: Math.max(0, size - Number(to)), end: size - 1 }
  if (to !== "" && Number(to) < Number(from)) return null
  if (Number(from) >= size) return "past the end"
  return { start: Number(from), end: to === "" ? size - 1 : Math.min(Number(to), size - 1) }
}
