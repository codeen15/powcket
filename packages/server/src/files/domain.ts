import { SETTINGS } from "../migrate/lock.ts"
import type { Db } from "../db/open.ts"
import { ApiError } from "../errors.ts"

const FILES_URL = "filesUrl"
const INSTANCE_ID = "instanceId"
const CHECK_MS = 5000

/** A random id of this powcket, the same for every copy of its server. A files domain shows it to prove where it leads. */
export async function instanceId(db: Db): Promise<string> {
  const known = await readSetting(db, INSTANCE_ID)
  if (known !== null) return known
  const value = JSON.stringify(crypto.randomUUID())
  await db.kysely.insertInto(SETTINGS).values({ key: INSTANCE_ID, value }).onConflict((conflict) => conflict.column("key").doNothing()).execute()
  return (await readSetting(db, INSTANCE_ID))!
}

/** The address files are served from, or null for the server's own. */
export const readFilesUrl = (db: Db): Promise<string | null> => readSetting(db, FILES_URL)

export async function saveFilesUrl(db: Db, url: string | null): Promise<void> {
  if (url === null) return void (await db.kysely.deleteFrom(SETTINGS).where("key", "=", FILES_URL).execute())
  const value = JSON.stringify(url)
  await db.kysely
    .insertInto(SETTINGS)
    .values({ key: FILES_URL, value })
    .onConflict((conflict) => conflict.column("key").doUpdateSet({ value }))
    .execute()
}

async function readSetting(db: Db, key: string): Promise<string | null> {
  const row = await db.kysely.selectFrom(SETTINGS).select("value").where("key", "=", key).executeTakeFirst()
  return row ? JSON.parse(row.value) : null
}

/** Returns the origin of a files domain. It needs HTTPS, because sites that use HTTPS can't show other files. */
export function parseFilesUrl(input: unknown): string {
  const url = typeof input === "string" && URL.canParse(input) ? new URL(input) : undefined
  const isLocal = url !== undefined && /^(localhost|127\.0\.0\.1|\[::1\])$/.test(url.hostname)
  const isOrigin = url !== undefined && url.href === `${url.origin}/`
  if (!isOrigin || !(url.protocol === "https:" || (isLocal && url.protocol === "http:")))
    throw wrongUrl("must look like https://assets.example.com, without a path")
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
