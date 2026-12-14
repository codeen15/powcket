import type { EntryEvent, FileEvent, TestEvent, WebhookEvent } from "@powcket/schema"
import { randomBytes } from "node:crypto"
import type { Kysely } from "kysely"
import { WEBHOOK_EVENTS, WEBHOOKS } from "../auth/tables.ts"

export type NewEvent = Omit<EntryEvent, "id" | "at"> | Omit<FileEvent, "id" | "at">

/** Writes an event for every webhook that is on, inside the caller's transaction. */
export type Recorder = (trx: Kysely<any>, event: NewEvent) => Promise<void>

/** `onRecorded` is called after each event, before its transaction ends. */
export function createRecorder(onRecorded: () => void = () => {}): Recorder {
  return async (trx, event) => {
    const webhooks = await trx.selectFrom(WEBHOOKS).select("id").where("enabled", "=", 1).execute()
    if (webhooks.length === 0) return
    await addEvent(trx, webhooks.map(({ id }) => id), event)
    onRecorded()
  }
}

export async function addEvent(trx: Kysely<any>, webhookIds: string[], about: NewEvent | Omit<TestEvent, "id" | "at">): Promise<void> {
  const event = { id: newEventId(), at: new Date().toISOString(), ...about } as WebhookEvent
  const data = JSON.stringify(event)
  await trx
    .insertInto(WEBHOOK_EVENTS)
    .values(webhookIds.map((webhookId) => ({ id: event.id, webhookId, data, createdAt: event.at })))
    .execute()
}

let lastTime = 0
let count = 0

/** A UUIDv7, which starts with the time. The 12 bits after that count, so ids made in one millisecond are in order too. */
export function newEventId(): string {
  const now = Date.now()
  if (now > lastTime) {
    lastTime = now
    count = 0
  } else if (++count > 0xfff) {
    lastTime++
    count = 0
  }
  const time = lastTime.toString(16).padStart(12, "0")
  const bytes = randomBytes(8)
  bytes[0] = (bytes[0]! & 0x3f) | 0x80
  const rest = bytes.toString("hex")
  return `${time.slice(0, 8)}-${time.slice(8)}-7${count.toString(16).padStart(3, "0")}-${rest.slice(0, 4)}-${rest.slice(4)}`
}
