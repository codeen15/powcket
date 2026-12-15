import { createHmac, randomBytes, timingSafeEqual } from "node:crypto"
import type { Kysely } from "kysely"
import { settingOnce } from "../settings.ts"

/** The cookie that marks a browser that has logged in to an account. */
export const DEVICE_COOKIE = "powcket_device"

/**
 * The mark of a browser that has logged in to an account, given as the hash of its email. Tries from that browser
 * don't use up the account's limit, so someone who uses it up from many networks can't keep the account's owner out.
 * It is signed and not stored, and it lets no one in: the password is still needed.
 */
export async function deviceMark(db: Kysely<any>, account: string): Promise<string> {
  return (await signatureOf(db, account)).toString("base64url")
}

export async function isKnownDevice(db: Kysely<any>, account: string, mark: string | undefined): Promise<boolean> {
  if (mark === undefined || !/^[\w-]{43}$/.test(mark)) return false
  return timingSafeEqual(Buffer.from(mark, "base64url"), await signatureOf(db, account))
}

async function signatureOf(db: Kysely<any>, account: string): Promise<Buffer> {
  const secret = await settingOnce(db, "deviceSecret", () => randomBytes(32).toString("base64url"))
  return createHmac("sha256", secret).update(account).digest()
}
