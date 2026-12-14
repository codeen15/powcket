import { createHmac, randomBytes } from "node:crypto"

// Signatures follow https://www.standardwebhooks.com, which has libraries that check them in most languages.

const PREFIX = "whsec_"

export const newWebhookSecret = (): string => PREFIX + randomBytes(32).toString("base64")

/** The value of the `webhook-signature` header. `timestamp` is in seconds. */
export function signWebhook(secret: string, id: string, timestamp: number, body: string): string {
  const key = Buffer.from(secret.slice(PREFIX.length), "base64")
  return `v1,${createHmac("sha256", key).update(`${id}.${timestamp}.${body}`).digest("base64")}`
}
