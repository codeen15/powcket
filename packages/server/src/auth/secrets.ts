import { createHash, randomBytes, scrypt, timingSafeEqual } from "node:crypto"

// Without I, L, O and U, which are easily mistaken for something else.
const CODE_CHARACTERS = "ABCDEFGHJKMNPQRSTVWXYZ0123456789"

// 16 MB per password, so a small server can handle several logins at once. They are stored with each
// hash, so raising them later doesn't invalidate older passwords.
const COST = { logN: 14, r: 8, p: 5 }
const HASH_BYTES = 32

export function newToken(): string {
  return `powcket_${randomBytes(32).toString("base64url")}`
}

export function newSessionId(): string {
  return randomBytes(32).toString("base64url")
}

/** A code that can be typed over, such as 7KQ2M-X0RTB-9DHWN-4CVEA. */
export function newCode(): string {
  const characters = Array.from(randomBytes(20), (byte) => CODE_CHARACTERS[byte % CODE_CHARACTERS.length])
  return [0, 5, 10, 15].map((start) => characters.slice(start, start + 5).join("")).join("-")
}

/** Makes every way of typing a code the same. */
export function normalizeCode(text: string): string {
  return text.replace(/[\s-]/g, "").toUpperCase()
}

/** For long random secrets, which can't be guessed. Passwords need `hashPassword`. */
export function hashSecret(secret: string): string {
  return createHash("sha256").update(secret).digest("hex")
}

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16)
  const { logN, r, p } = COST
  const hash = await derive(password, salt, logN, r, p)
  return ["scrypt", logN, r, p, salt.toString("base64url"), hash.toString("base64url")].join("$")
}

/** Without a stored hash this takes just as long, so the response time doesn't reveal which accounts exist. */
export async function verifyPassword(password: string, stored: string | undefined): Promise<boolean> {
  if (stored === undefined) {
    await derive(password, randomBytes(16), COST.logN, COST.r, COST.p)
    return false
  }
  const [, logN, r, p, salt, hash] = stored.split("$")
  const actual = await derive(password, Buffer.from(salt!, "base64url"), Number(logN), Number(r), Number(p))
  return timingSafeEqual(actual, Buffer.from(hash!, "base64url"))
}

function derive(password: string, salt: Buffer, logN: number, r: number, p: number): Promise<Buffer> {
  const N = 2 ** logN
  const options = { N, r, p, maxmem: 256 * N * r }
  return new Promise((resolve, reject) =>
    // Keyboards and systems write accents in different ways, which NFKC makes equal.
    scrypt(password.normalize("NFKC"), salt, HASH_BYTES, options, (error, key) => (error ? reject(error) : resolve(key))),
  )
}
