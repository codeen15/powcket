import { createHmac, randomBytes, timingSafeEqual } from "node:crypto"
import type { Kysely } from "kysely"
import { settingOnce } from "../settings.ts"

const PREFIX = "powcket_preview_"
const LIFETIME_MS = 60 * 60 * 1000

export const isPreviewKey = (token: string): boolean => token.startsWith(PREFIX)

/** A key with which a website can read drafts for an hour. It is signed and not stored, so it can't be listed or removed. */
export async function makePreviewKey(db: Kysely<any>, userId: string, now: Date): Promise<string> {
  const payload = Buffer.from(JSON.stringify({ u: userId, e: now.getTime() + LIFETIME_MS })).toString("base64url")
  return `${PREFIX}${payload}.${(await signatureOf(db, payload)).toString("base64url")}`
}

/** The id of whoever made the key, or null if it isn't one of ours or is too old. */
export async function readPreviewKey(db: Kysely<any>, key: string, now: Date): Promise<string | null> {
  const [, payload, signature] = /^([\w-]+)\.([\w-]{43})$/.exec(key.slice(PREFIX.length)) ?? []
  if (payload === undefined || signature === undefined) return null
  if (!timingSafeEqual(Buffer.from(signature, "base64url"), await signatureOf(db, payload))) return null
  const { u, e } = JSON.parse(Buffer.from(payload, "base64url").toString()) as { u: string; e: number }
  return e > now.getTime() ? u : null
}

async function signatureOf(db: Kysely<any>, payload: string): Promise<Buffer> {
  const secret = await settingOnce(db, "previewSecret", () => randomBytes(32).toString("base64url"))
  return createHmac("sha256", secret).update(payload).digest()
}
