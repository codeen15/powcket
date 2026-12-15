import { expect, test } from "vitest"
import { newWebhookSecret, signWebhook } from "../../server/src/webhooks/sign.ts"
import { readWebhook, WebhookError } from "../src/webhooks.ts"

const secret = newWebhookSecret()
const events = [{ id: "1", at: "2026-12-14T09:30:00.000Z", event: "file.deleted", file: { id: "f" } }]
const MINUTE = 60

function request({ body = JSON.stringify({ events }), sentBody = body, ahead = 0, headers = {} }: { body?: string; sentBody?: string; ahead?: number; headers?: Record<string, string | null> } = {}) {
  const timestamp = Math.floor(Date.now() / 1000) + ahead
  const all: Record<string, string | null> = {
    "webhook-id": "msg_1",
    "webhook-timestamp": String(timestamp),
    "webhook-signature": signWebhook(secret, "msg_1", timestamp, body),
    ...headers,
  }
  return new Request("https://www.example.com/hook", { method: "POST", body: sentBody, headers: Object.entries(all).filter((pair): pair is [string, string] => pair[1] !== null) })
}

test("gives the events of a request that powcket signed", async () => {
  expect(await readWebhook(request(), secret)).toEqual(events)
  expect(await readWebhook(request({ ahead: -4 * MINUTE }), secret)).toEqual(events)
  const { headers } = request()
  const several = `v1,${btoa("x".repeat(32))} v1a,abc ${headers.get("webhook-signature")}`
  expect(await readWebhook(request({ headers: { "webhook-signature": several } }), secret)).toEqual(events)
})

const refused: [string, () => Request, (string | undefined)?][] = [
  ["another secret", () => request(), newWebhookSecret()],
  ["a changed body", () => request({ sentBody: JSON.stringify({ events: [] }) })],
  ["an old request", () => request({ ahead: -6 * MINUTE })],
  ["a request from the future", () => request({ ahead: 6 * MINUTE })],
  ["no id", () => request({ headers: { "webhook-id": null } })],
  ["another id", () => request({ headers: { "webhook-id": "msg_2" } })],
  ["no time", () => request({ headers: { "webhook-timestamp": null } })],
  ["a time that isn't a number", () => request({ headers: { "webhook-timestamp": "soon" } })],
  ["no signature", () => request({ headers: { "webhook-signature": null } })],
  ["a signature that isn't base64", () => request({ headers: { "webhook-signature": "v1,%%%" } })],
  ["a body that isn't JSON", () => request({ body: "hello" })],
  ["a body without events", () => request({ body: "{}" })],
  ["null", () => request({ body: "null" })],
]
test.each(refused)("refuses %s", async (_, make, key = secret) => {
  await expect(readWebhook(make(), key)).rejects.toThrow(WebhookError)
})

// Anyone can send to a webhook's address, and all this happens before the signature is known to be right.
test("refuses a body over 1 MB, and reads no more of it", async () => {
  const declared = request({ headers: { "content-length": String(1024 * 1024 + 1) } })
  await expect(readWebhook(declared, secret)).rejects.toThrow("The webhook request is larger than powcket sends")
  expect(declared.bodyUsed).toBe(false)
  let pulled = 0
  const endless = new ReadableStream({ pull: (controller) => void (pulled++, controller.enqueue(new Uint8Array(64 * 1024))) })
  const { headers } = request()
  const streamed = new Request("https://www.example.com/hook", { method: "POST", body: endless, headers, duplex: "half" } as RequestInit)
  await expect(readWebhook(streamed, secret)).rejects.toThrow("The webhook request is larger than powcket sends")
  expect(pulled).toBeLessThanOrEqual(18)
  const largest = JSON.stringify({ events: Array.from({ length: 100 }, (_, n) => ({ ...events[0], id: String(n) })) })
  expect(await readWebhook(request({ body: largest }), secret)).toHaveLength(100)
})

test("checks at most 5 signatures", async () => {
  const right = request().headers.get("webhook-signature")!
  const wrong = `v1,${btoa("x".repeat(32))}`
  const signatures = (count: number) => [...Array.from({ length: count - 1 }, () => wrong), right].join(" ")
  expect(await readWebhook(request({ headers: { "webhook-signature": signatures(5) } }), secret)).toEqual(events)
  await expect(readWebhook(request({ headers: { "webhook-signature": signatures(6) } }), secret)).rejects.toThrow("The webhook request has more signatures than powcket sends")
})

test.each([undefined, "", "whsec_", "whsec_%%%", "secret"])("says when the secret is %j", async (key) => {
  await expect(readWebhook(request(), key)).rejects.toThrow(/secret.*whsec_/)
})
