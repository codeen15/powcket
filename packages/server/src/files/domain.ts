import { isWebAddress } from "@powcket/schema/validate"
import type { Db } from "../db/open.ts"
import { ApiError } from "../errors.ts"
import { readSetting, saveSetting, settingOnce } from "../settings.ts"

const FILES_URL = "filesUrl"
const INSTANCE_ID = "instanceId"
export const CHECK_MS = 5000

/** A random id of this powcket, the same for every copy of its server. A files domain shows it to prove where it leads. */
export const instanceId = (db: Db): Promise<string> => settingOnce(db.kysely, INSTANCE_ID, () => crypto.randomUUID())

/** The address files are served from, or null for the server's own. */
export const readFilesUrl = (db: Db): Promise<string | null> => readSetting(db.kysely, FILES_URL)

export const saveFilesUrl = (db: Db, url: string | null): Promise<void> => saveSetting(db.kysely, FILES_URL, url)

/** Returns the origin of a files domain. It needs HTTPS, because sites that use HTTPS can't show other files. */
export const parseFilesUrl = (input: unknown): string => parseOrigin(input, "https://assets.example.com")

/** Returns the origin of an address without a path. It needs HTTPS, except on this computer. */
export function parseOrigin(input: unknown, example: string): string {
  const url = typeof input === "string" && URL.canParse(input) ? new URL(input) : undefined
  if (!url || url.href !== `${url.origin}/` || !isWebAddress(url)) throw wrongUrl(`must look like ${example}, without a path`)
  return url.origin
}

export function wrongUrl(message: string): ApiError {
  return new ApiError("invalid", `"url" ${message}`, [{ path: "url", message }])
}

export const hostOf = (url: string): string => new URL(url).host

/** The files domain, unless it is the address of the admin, which has to stay reachable. */
export async function usableFilesUrl(db: Db, publicUrl: string | undefined): Promise<string | null> {
  const url = await readFilesUrl(db)
  return url !== null && publicUrl !== undefined && hostOf(url) === hostOf(publicUrl) ? null : url
}

/** What goes in front of the addresses of files. */
export async function filesBase(db: Db, publicUrl: string | undefined, requestUrl: string): Promise<string> {
  return (await usableFilesUrl(db, publicUrl)) ?? publicUrl ?? new URL(requestUrl).origin
}

/**
 * Whether the server behind `url` is this powcket. Only says yes or no, so nothing can be learned about other
 * addresses this server can reach.
 */
export async function checkDomain(url: string, id: string, timeout = CHECK_MS): Promise<boolean> {
  try {
    const answer = await fetch(`${url}/files/check`, { redirect: "error", signal: AbortSignal.timeout(timeout) })
    const reader = answer.body?.getReader()
    if (!answer.ok || !reader) return false
    let text = ""
    const decoder = new TextDecoder()
    while (text.length <= 100) {
      const { done, value } = await reader.read()
      if (done) return text.trim() === id
      text += decoder.decode(value, { stream: true })
    }
    await reader.cancel()
    return false
  } catch {
    return false // unreachable, too slow, or sent us elsewhere
  }
}
