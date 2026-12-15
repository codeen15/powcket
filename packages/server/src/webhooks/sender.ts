import { createHash } from "node:crypto"
import type { TestEvent, WebhookEvent } from "@powcket/schema"
import { isThisComputer } from "@powcket/schema/validate"
import { WEBHOOK_EVENTS, WEBHOOKS } from "../auth/tables.ts"
import type { Db } from "../db/open.ts"
import { ApiError } from "../errors.ts"
import { newEventId } from "./events.ts"
import { postTo, type Place } from "./request.ts"
import { signWebhook } from "./sign.ts"

const SECOND = 1000
const MINUTE = 60 * SECOND
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR

const MAX_EVENTS = 100
/** How long to wait after each failure in a row. The last one repeats. */
const PAUSES = [10 * SECOND, MINUTE, 5 * MINUTE, 30 * MINUTE, 2 * HOUR, 6 * HOUR]
const GIVE_UP = 3 * DAY
/** How long a server may take for one request. After that, another takes over, because this one must have crashed. */
const CLAIM = MINUTE
const LOCAL_ONLY = "powcket dev only calls this computer"
const NEVER = "powcket doesn't call link-local addresses, such as 169.254.169.254, where a cloud keeps the server's secrets."
const QUIET = "it didn't accept the request. Its address is on the server's own network, so powcket doesn't say more."

export type Sender = {
  /** Something was recorded: send it after the pause. */
  wake(): void
  /** Sends to one webhook right away, whenever its next try is. */
  sendNow(id: string): Promise<void>
  /** Sends only a test event. Null if it arrived, or what went wrong. */
  test(id: string): Promise<string | null>
  stop(): Promise<void>
}
export type SenderOptions = {
  /** Only call addresses on this computer. For `powcket dev`, which may have a copy of the live database. */
  localOnly: boolean
  now?: () => Date
  /** How long events are collected, so that publishing much at once becomes one request. */
  pauseMs?: number | undefined
  /** How often to look for what another server left, or what is due again. */
  pollMs?: number
  timeoutMs?: number
}

type Webhook = { id: string; name: string; url: string; secret: string; attempts: number; failingSince: string | null }

/**
 * Sends recorded events to their webhooks. Events stay in the database until the website has accepted them, so a
 * restart loses nothing. Servers that share a database claim a webhook while they send to it.
 */
export function createSender(db: Db, options: SenderOptions): Sender {
  const { localOnly, now = () => new Date(), pauseMs = 2 * SECOND, pollMs = 30 * SECOND, timeoutMs = 10 * SECOND } = options
  const { kysely } = db
  const stopping = new AbortController()
  const inMs = (ms: number) => new Date(now().getTime() + ms).toISOString()

  /** Sends one request. Null if it was accepted, or what went wrong, without what the website answered. */
  async function post({ url, secret }: Webhook, events: WebhookEvent[]): Promise<string | null> {
    // The same when exactly these events are sent again. With one more it has to change, because websites that go by
    // the Standard Webhooks specification skip a request with an id that they have seen.
    const id = `msg_${createHash("sha256").update(events.map((event) => event.id).join()).digest("hex").slice(0, 32)}`
    const timestamp = Math.floor(now().getTime() / SECOND)
    const body = JSON.stringify({ events })
    const timeout = AbortSignal.timeout(timeoutMs)
    try {
      const { status, place } = await postTo(url, {
        body,
        headers: {
          "content-type": "application/json",
          "user-agent": "powcket",
          "webhook-id": id,
          "webhook-timestamp": String(timestamp),
          "webhook-signature": signWebhook(secret, id, timestamp, body),
        },
        signal: AbortSignal.any([stopping.signal, timeout]),
      })
      if (status >= 200 && status < 300) return null
      if (isQuiet(place)) return QUIET
      if (status >= 300 && status < 400) return "it sent the request to another address"
      return `it answered ${status}`
    } catch (error) {
      const { place } = error as { place?: Place }
      if (place === "never") return NEVER
      if (isQuiet(place)) return QUIET
      return timeout.aborted ? `it didn't answer within ${timeoutMs / SECOND} seconds` : "it couldn't be reached"
    }
  }
  /**
   * What went wrong on the server's own network is kept to one answer, or a test would say which of its addresses
   * and ports answer. powcket dev only calls this computer, where saying more gives nothing away.
   */
  const isQuiet = (place: Place | undefined) => !localOnly && place === "inside"

  /** Sends what is waiting for a webhook. `early` also does so before its next try is due. */
  async function deliver(id: string, early: boolean): Promise<void> {
    let claim: string | null = null
    /** Changes the webhook, as long as no other server took it over. */
    const update = (values: object) => {
      const query = kysely.updateTable(WEBHOOKS).set(values).where("id", "=", id)
      if (claim !== null) return query.where("claimedUntil", "=", claim)
      return query.where((eb) => eb.or([eb("claimedUntil", "is", null), eb("claimedUntil", "<=", inMs(0))]))
    }
    const take = async () => {
      const until = inMs(CLAIM)
      let query = update({ claimedUntil: until }).where("enabled", "=", 1)
      if (!early) query = query.where((eb) => eb.or([eb("nextAttemptAt", "is", null), eb("nextAttemptAt", "<=", inMs(0))]))
      const { numUpdatedRows } = await query.executeTakeFirst()
      if (numUpdatedRows === 0n) return false
      claim = until
      return true
    }
    if (!(await take())) return

    try {
      do {
        // Read again each time, because an owner may have changed the address.
        const webhook = (await kysely.selectFrom(WEBHOOKS).selectAll().where("id", "=", id).executeTakeFirst()) as Webhook | undefined
        if (!webhook) return // just deleted
        const tooOld = new Date(now().getTime() - GIVE_UP).toISOString()
        const { numDeletedRows } = await kysely.deleteFrom(WEBHOOK_EVENTS).where("webhookId", "=", id).where("createdAt", "<", tooOld).executeTakeFirst()
        if (numDeletedRows > 0n) {
          await update({ droppedAt: inMs(0) }).execute()
          console.error(`The webhook "${webhook.name}" lost ${numDeletedRows} events that couldn't be sent for 3 days.`)
        }
        const rows = await kysely.selectFrom(WEBHOOK_EVENTS).select(["id", "data"]).where("webhookId", "=", id).orderBy("id").limit(MAX_EVENTS).execute()
        if (rows.length === 0) return

        const problem = await post(webhook, rows.map((row) => JSON.parse(row.data)))
        if (problem !== null) {
          if (stopping.signal.aborted) return
          const attempts = webhook.attempts + 1
          const pause = PAUSES[Math.min(attempts, PAUSES.length) - 1]!
          await update({ problem, attempts, failingSince: webhook.failingSince ?? inMs(0), nextAttemptAt: inMs(pause) }).execute()
          if (webhook.failingSince === null) console.error(`The webhook "${webhook.name}" failed: ${problem}. powcket tries again by itself.`)
          if (pause < pollMs) schedule(pause)
          return
        }
        // By id, because more may have been recorded meanwhile.
        await kysely.deleteFrom(WEBHOOK_EVENTS).where("webhookId", "=", id).where("id", "in", rows.map((row) => row.id)).execute()
        await update({ lastSentAt: inMs(0), problem: null, failingSince: null, attempts: 0, nextAttemptAt: null }).execute()
        if (webhook.failingSince !== null) console.log(`The webhook "${webhook.name}" works again.`)
      } while (!stopping.signal.aborted && (await take()))
    } finally {
      await update({ claimedUntil: null }).execute()
    }
  }

  // One at a time for each webhook. What is asked meanwhile is done after it, because the one that is running may
  // already have looked for events.
  const running = new Map<string, { done: Promise<void>; next?: Promise<void> }>()
  function deliverInTurn(id: string, early: boolean): Promise<void> {
    const current = running.get(id)
    if (current) return (current.next ??= current.done.catch(() => {}).then(() => deliverInTurn(id, early)))
    const done = deliver(id, early).finally(() => running.delete(id))
    running.set(id, { done })
    return done
  }

  let isFailing = false
  /** Sends to every webhook whose turn it is. */
  async function run(): Promise<void> {
    if (stopping.signal.aborted) return
    try {
      // Left by a change that was saved while its webhook was deleted or switched off.
      // Looked up first, because writing waits for anyone else who writes, and there is almost never anything.
      const isOn = kysely.selectFrom(WEBHOOKS).select("id").where("enabled", "=", 1)
      const left = await kysely.selectFrom(WEBHOOK_EVENTS).select("id").where("webhookId", "not in", isOn).limit(1).execute()
      if (left.length > 0) await kysely.deleteFrom(WEBHOOK_EVENTS).where("webhookId", "not in", isOn).execute()
      const due = await kysely
        .selectFrom(WEBHOOKS)
        .select(["id", "url"])
        .where("enabled", "=", 1)
        .where((eb) => eb.or([eb("nextAttemptAt", "is", null), eb("nextAttemptAt", "<=", inMs(0))]))
        .where("id", "in", kysely.selectFrom(WEBHOOK_EVENTS).select("webhookId"))
        .execute()
      await Promise.all(due.filter(({ url }) => mayCall(url)).map(({ id }) => deliverInTurn(id, false)))
      isFailing = false
    } catch (error) {
      if (!isFailing) console.error("Couldn't send webhooks:", (error as Error).message)
      isFailing = true
    }
  }
  const mayCall = (url: string) => !localOnly || isThisComputer(new URL(url).hostname)

  const runs = new Set<Promise<void>>()
  function track<T>(work: Promise<T>): Promise<T> {
    const settled: Promise<void> = work.then(() => {}, () => {}).finally(() => runs.delete(settled))
    runs.add(settled)
    return work
  }

  let timer: NodeJS.Timeout | undefined
  let dueAt = Infinity
  /** Runs after a while, or sooner if that was already planned. */
  function schedule(ms: number): void {
    if (stopping.signal.aborted || dueAt <= Date.now() + ms) return
    clearTimeout(timer)
    dueAt = Date.now() + ms
    timer = setTimeout(() => {
      dueAt = Infinity
      void track(run())
    }, ms).unref()
  }
  const poll = setInterval(() => void track(run()), pollMs).unref()
  schedule(pauseMs) // what an earlier server left

  const find = async (id: string): Promise<Webhook> => {
    const webhook = await kysely.selectFrom(WEBHOOKS).selectAll().where("id", "=", id).executeTakeFirst()
    if (!webhook) throw new ApiError("not_found", "There is no webhook with this id")
    return webhook as Webhook
  }

  return {
    wake: () => schedule(pauseMs),
    async sendNow(id) {
      const { url } = await find(id)
      if (mayCall(url)) await track(deliverInTurn(id, true))
    },
    async test(id) {
      const webhook = await find(id)
      if (!mayCall(webhook.url)) return LOCAL_ONLY
      const event: TestEvent = { id: newEventId(), at: new Date().toISOString(), event: "test" }
      return track(post(webhook, [event]))
    },
    async stop() {
      clearTimeout(timer)
      clearInterval(poll)
      stopping.abort()
      await Promise.all(runs)
    },
  }
}
