import type { WebhookEvent } from "@powcket/schema"

export type { EntryEvent, FileEvent, TestEvent, WebhookEvent } from "@powcket/schema"

const PREFIX = "whsec_"
/** How many seconds a request may be off, so that someone who saw one can't send it again later. */
const TOLERANCE = 5 * 60
/** powcket sends at most 100 events at once, which is far less, and one signature. More are for changing secrets. */
const MAX_BODY = 1024 * 1024
const MAX_SIGNATURES = 5
const TOO_LARGE = "The webhook request is larger than powcket sends"

/** A request that didn't come from powcket, is too old, or was changed on the way. */
export class WebhookError extends Error {
  override name = "WebhookError"
}

/**
 * Checks that a request comes from powcket and gives its events. Throws a `WebhookError` if it doesn't. `secret` is
 * the one that powcket showed when the webhook was added.
 */
export async function readWebhook(request: Request, secret: string | undefined): Promise<WebhookEvent[]> {
  const bytes = secret?.startsWith(PREFIX) ? decode(secret.slice(PREFIX.length)) : null
  if (!bytes || bytes.length === 0) throw new WebhookError("The webhook secret is missing or wrong. It starts with whsec_")
  const id = request.headers.get("webhook-id")
  const timestamp = request.headers.get("webhook-timestamp")
  const signatures = request.headers.get("webhook-signature")
  if (!id || !timestamp || !signatures) throw new WebhookError("The request has no webhook signature")
  if (!(Math.abs(Date.now() / 1000 - Number(timestamp)) <= TOLERANCE)) throw new WebhookError("The webhook request is too old, or this server's clock is wrong")

  const list = signatures.split(" ").filter(Boolean)
  if (list.length > MAX_SIGNATURES) throw new WebhookError("The webhook request has more signatures than powcket sends")
  // Anyone can send to the webhook's address, so the body is only read up to what powcket would send.
  if (Number(request.headers.get("content-length")) > MAX_BODY) throw new WebhookError(TOO_LARGE)
  const body = await textOf(request)
  const key = await crypto.subtle.importKey("raw", bytes, { name: "HMAC", hash: "SHA-256" }, false, ["verify"])
  const signed = new TextEncoder().encode(`${id}.${timestamp}.${body}`)
  if (!(await someAsync(list, (signature) => isSignature(key, signature, signed)))) throw new WebhookError("The webhook signature is wrong")

  let events: unknown
  try {
    events = JSON.parse(body)?.events
  } catch {
    // told below
  }
  if (!Array.isArray(events)) throw new WebhookError("The webhook request has no events")
  return events
}

/** The body as text, or a WebhookError once it is longer than MAX_BODY, whatever the request said its length is. */
async function textOf(request: Request): Promise<string> {
  if (!request.body) return ""
  const reader = request.body.getReader()
  const chunks: Uint8Array[] = []
  let size = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    size += value.byteLength
    if (size > MAX_BODY) {
      await reader.cancel()
      throw new WebhookError(TOO_LARGE)
    }
    chunks.push(value)
  }
  const all = new Uint8Array(size)
  let at = 0
  for (const chunk of chunks) all.set(chunk, (at += chunk.byteLength) - chunk.byteLength)
  return new TextDecoder().decode(all)
}

async function isSignature(key: CryptoKey, signature: string, signed: Uint8Array<ArrayBuffer>): Promise<boolean> {
  const bytes = signature.startsWith("v1,") ? decode(signature.slice("v1,".length)) : null
  return bytes !== null && crypto.subtle.verify("HMAC", key, bytes, signed)
}

async function someAsync<T>(items: T[], check: (item: T) => Promise<boolean>): Promise<boolean> {
  for (const item of items) if (await check(item)) return true
  return false
}

function decode(base64: string): Uint8Array<ArrayBuffer> | null {
  try {
    return Uint8Array.from(atob(base64), (letter) => letter.charCodeAt(0))
  } catch {
    return null
  }
}
