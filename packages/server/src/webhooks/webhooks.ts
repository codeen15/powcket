import { isStorableText, isThisComputer, type Issue } from "@powcket/schema/validate"
import type { Kysely } from "kysely"
import { WEBHOOK_EVENTS, WEBHOOKS } from "../auth/tables.ts"
import type { Db } from "../db/open.ts"
import { ApiError } from "../errors.ts"
import type { Sender } from "./sender.ts"
import { newWebhookSecret } from "./sign.ts"

const MAX_NAME = 60
const MAX_URL = 2000

export type Webhook = {
  id: string
  name: string
  url: string
  enabled: boolean
  createdAt: string
  lastSentAt: string | null
  failingSince: string | null
  /** Why the last try failed, such as "it answered 500". */
  problem: string | null
  nextAttemptAt: string | null
  /** When events were last given up on. */
  droppedAt: string | null
  /** How many events still have to be sent. */
  waiting: number
  /** Not called, because this is `powcket dev` and the address is on another computer. */
  skipped: boolean
}

/** Input is checked here, so it can come straight from a request. A secret is only returned when it is made. */
export interface Webhooks {
  /** Oldest first. */
  list(): Promise<Webhook[]>
  create(input: unknown): Promise<{ webhook: Webhook; secret: string }>
  /** Changes the name, the address, or whether it is on. */
  change(id: string, input: unknown): Promise<Webhook>
  /** Makes a new secret. The old one stops working. */
  renewSecret(id: string): Promise<{ webhook: Webhook; secret: string }>
  /** Sends a test. Null if it arrived, or what went wrong. */
  test(id: string): Promise<string | null>
  /** Sends what is waiting without waiting for the next try. */
  retry(id: string): Promise<Webhook>
  remove(id: string): Promise<void>
}

/**
 * A webhook that starts again, without the failures so far. Without the claim, a try that is still running can't
 * write its result over this.
 */
const FRESH = { problem: null, failingSince: null, attempts: 0, nextAttemptAt: null, droppedAt: null, claimedUntil: null }

export function createWebhooks(db: Db, sender: Sender, { localOnly }: { localOnly: boolean }): Webhooks {
  const { kysely } = db

  async function read(id?: string): Promise<Webhook[]> {
    let query = kysely.selectFrom(WEBHOOKS).selectAll(WEBHOOKS).orderBy("createdAt").orderBy("id")
    if (id !== undefined) query = query.where("id", "=", id)
    const rows = await query
      .select((eb) =>
        eb.selectFrom(WEBHOOK_EVENTS).select((event) => event.fn.countAll().as("count")).whereRef(`${WEBHOOK_EVENTS}.webhookId`, "=", `${WEBHOOKS}.id`).as("waiting"),
      )
      .execute()
    return rows.map((row) => ({
      id: row.id,
      name: row.name,
      url: row.url,
      enabled: row.enabled === 1,
      createdAt: row.createdAt,
      lastSentAt: row.lastSentAt,
      failingSince: row.failingSince,
      problem: row.problem,
      nextAttemptAt: row.nextAttemptAt,
      droppedAt: row.droppedAt,
      waiting: Number(row.waiting), // Postgres returns large numbers as text
      skipped: localOnly && !isThisComputer(new URL(row.url).hostname),
    }))
  }

  async function get(id: string): Promise<Webhook> {
    const [webhook] = await read(id)
    if (!webhook) throw new ApiError("not_found", "There is no webhook with this id")
    return webhook
  }

  const dropWaiting = (trx: Kysely<any>, id: string) => trx.deleteFrom(WEBHOOK_EVENTS).where("webhookId", "=", id).execute()

  return {
    list: () => read(),

    async create(input) {
      const { name, url } = check(input, ["name", "url"])
      const id = crypto.randomUUID()
      const secret = newWebhookSecret()
      await kysely.insertInto(WEBHOOKS).values({ id, name, url, secret, enabled: 1, createdAt: new Date().toISOString(), attempts: 0 }).execute()
      return { webhook: await get(id), secret }
    },

    async change(id, input) {
      const { enabled, ...change } = check(input, ["name", "url", "enabled"], true)
      const old = await get(id)
      const startsAgain = enabled === false || (change.url !== undefined && change.url !== old.url)
      const values = { ...change, ...(enabled !== undefined && { enabled: enabled ? 1 : 0 }), ...(startsAgain && FRESH) }
      if (Object.keys(values).length > 0)
        await kysely.transaction().execute(async (trx) => {
          await trx.updateTable(WEBHOOKS).set(values).where("id", "=", id).execute()
          if (enabled === false) await dropWaiting(trx, id)
        })
      sender.wake()
      return get(id)
    },

    async renewSecret(id) {
      const webhook = await get(id)
      const secret = newWebhookSecret()
      await kysely.updateTable(WEBHOOKS).set({ secret }).where("id", "=", id).execute()
      return { webhook, secret }
    },

    test: (id) => sender.test(id),

    async retry(id) {
      await sender.sendNow(id)
      return get(id)
    },

    async remove(id) {
      await get(id)
      await kysely.transaction().execute(async (trx) => {
        await trx.deleteFrom(WEBHOOKS).where("id", "=", id).execute()
        await dropWaiting(trx, id)
      })
    },
  }
}

type Input = { name: string; url: string; enabled: boolean }

const READ: { [K in keyof Input]: { read(value: unknown): Input[K] | undefined; problem: string } } = {
  name: {
    read(value) {
      const name = isStorableText(value) ? value.trim() : ""
      return name.length >= 1 && name.length <= MAX_NAME ? name : undefined
    },
    problem: `must be 1 to ${MAX_NAME} characters`,
  },
  url: {
    read(value) {
      const url = typeof value === "string" && URL.canParse(value) ? new URL(value) : undefined
      const isUsable = url && /^https?:$/.test(url.protocol) && url.username === "" && url.password === "" && url.href.length <= MAX_URL
      return isUsable ? url.href : undefined
    },
    problem: `must be an address that starts with https:// or http://, has no user name or password in it, and is at most ${MAX_URL} characters`,
  },
  enabled: { read: (value) => (typeof value === "boolean" ? value : undefined), problem: "must be true or false" },
}

function check<K extends keyof Input>(input: unknown, names: K[], partial: true): Partial<Pick<Input, K>>
function check<K extends keyof Input>(input: unknown, names: K[]): Pick<Input, K>
function check(input: unknown, names: (keyof Input)[], partial = false): Partial<Input> {
  if (typeof input !== "object" || input === null || Array.isArray(input)) throw invalid([{ path: "input", message: "must be an object" }])
  const given = input as Record<string, unknown>
  const issues: Issue[] = []
  const checked: Record<string, unknown> = {}
  for (const name of names) {
    if (partial && given[name] === undefined) continue
    checked[name] = READ[name].read(given[name])
    if (checked[name] === undefined) issues.push({ path: name, message: READ[name].problem })
  }
  for (const name of Object.keys(given)) if (!(names as string[]).includes(name)) issues.push({ path: name, message: "is not a known setting" })
  if (issues.length > 0) throw invalid(issues)
  return checked
}

function invalid(issues: Issue[]): ApiError {
  return new ApiError("invalid", issues.map(({ path, message }) => `"${path}" ${message}`).join("; "), issues)
}
