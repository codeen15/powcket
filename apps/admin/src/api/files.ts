import type { UpdatedBy } from "@powcket/schema"
import { api, ApiFailure, readAnswer } from "./client.ts"

// These mirror what the server's file routes send and take (packages/server/src/api/files.ts). The admin never
// imports the server, so a change there needs the same change here.

export const KINDS = ["image", "video", "document", "other"] as const
export type Kind = (typeof KINDS)[number]

export type MediaItem = {
  id: string
  /** Its address for everyone, which may be on the files domain. */
  url: string
  /** Its address on this server. The admin only shows files from here, because its security policy allows no other. */
  path: string
  /** A small picture for the admin, or null. */
  thumbnailPath: string | null
  /** As it was uploaded. */
  name: string
  type: string
  kind: Kind
  size: number
  width: number | null
  height: number | null
  alt: string
  createdAt: string
  createdBy: UpdatedBy | null
}

/** An entry that uses a file. */
export type Usage = { entity: string; kind: "collection" | "singleton"; id: string; title: string | null; published: boolean }

const enc = encodeURIComponent

/** The most bytes a file can have, as the server last said. */
let maxUpload: number | null = null

/** Newest first. */
export async function findFiles(query: { search?: string; kind?: Kind; limit: number; offset: number }): Promise<{ files: MediaItem[]; total: number }> {
  const params = new URLSearchParams({ limit: String(query.limit), offset: String(query.offset) })
  if (query.search) params.set("search", query.search)
  if (query.kind) params.set("kind", query.kind)
  const { files, total, maxUpload: most } = await api<{ files: MediaItem[]; total: number; maxUpload: number }>("GET", `/api/files?${params}`)
  maxUpload = most
  return { files, total }
}
export const getFile = (id: string) => api<MediaItem & { usage: Usage[] }>("GET", `/api/files/${enc(id)}`)
export const setAlt = (id: string, alt: string) => api<MediaItem>("PATCH", `/api/files/${enc(id)}`, { alt })
/** The server refuses to delete a file that is used (`in_use`, with `usage`), unless forced. */
export const deleteFile = (id: string, force: boolean) => api<null>("DELETE", `/api/files/${enc(id)}${force ? "?force=true" : ""}`)

/** Uploads a file. This isn't `fetch`, which can't say how far it is. */
export async function sendFile(file: File, { signal, onProgress }: { signal: AbortSignal; onProgress(share: number): void }): Promise<MediaItem> {
  // The server closes the connection on a file that is too large, and the browser then can't read why. So ask first.
  if (maxUpload === null) await findFiles({ limit: 1, offset: 0 })
  if (maxUpload !== null && file.size > maxUpload)
    throw new ApiFailure("too_large", 413, `The file is larger than ${maxUpload / 1024 / 1024} MB`)
  signal.throwIfAborted()

  return new Promise((resolve, reject) => {
    const request = new XMLHttpRequest()
    request.open("POST", `/api/files?name=${enc(file.name)}`)
    request.setRequestHeader("accept", "application/json")
    request.setRequestHeader("content-type", "application/octet-stream")
    request.upload.onprogress = ({ lengthComputable, loaded, total }) => {
      if (lengthComputable) onProgress(loaded / total)
    }
    request.onload = () => {
      try {
        resolve(readAnswer(request.status, request.responseText) as MediaItem)
      } catch (error) {
        reject(error as Error)
      }
    }
    // The server closes the connection when it refuses a file early, and the browser then can't read why. Another
    // request tells whether the session ended or the server is gone.
    request.onerror = () =>
      findFiles({ limit: 1, offset: 0 }).then(
        () => reject(new ApiFailure("interrupted", 0, "The connection was lost, or the server stopped the upload. Try again.")),
        reject,
      )
    request.onabort = () => reject(new DOMException("The upload was cancelled", "AbortError"))
    signal.addEventListener("abort", () => request.abort(), { once: true })
    request.send(file)
  })
}

/** Stores the small picture that the admin shows for a file. */
export async function sendThumbnail(id: string, image: Blob): Promise<MediaItem> {
  const response = await fetch(`/api/files/${enc(id)}/thumbnail`, { method: "PUT", credentials: "same-origin", body: image })
  return readAnswer(response.status, await response.text()) as MediaItem
}
