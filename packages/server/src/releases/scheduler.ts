import type { Db } from "../db/open.ts"
import type { Releases } from "./releases.ts"
import { RELEASES } from "./tables.ts"

const SECOND = 1000

export type Scheduler = {
  /** A schedule changed: look again. */
  wake(): void
  /** Waits for a release that is being published. */
  stop(): Promise<void>
}
export type SchedulerOptions = {
  now?: () => Date
  /** How often to look for releases that another server scheduled. */
  pollMs?: number
  /** How long a server may take for one release. After that, another takes over, because this one must have crashed. */
  claimMs?: number
}

/**
 * Publishes scheduled releases when their time comes, or at the start if it passed while no server was running. Servers
 * that share a database claim a release before they publish it, so only one does. `releases` gives the ones being
 * served, which change with the schema.
 */
export function createScheduler(db: Db, releases: () => Releases, options: SchedulerOptions = {}): Scheduler {
  const { now = () => new Date(), pollMs = 15 * SECOND, claimMs = 60 * SECOND } = options
  const { kysely } = db
  let stopped = false
  let failing = false

  const report = (error: unknown) => {
    if (!failing) console.error("Couldn't publish scheduled releases:", (error as Error).message)
    failing = true
  }

  /** Releases whose time has come, and those whose server took too long. */
  const due = (time: string) => (eb: any) =>
    eb.or([
      eb.and([eb("status", "=", "scheduled"), eb("publishAt", "<=", time)]),
      eb.and([eb("status", "=", "publishing"), eb("claimedUntil", "<", time)]),
    ])

  async function publish(id: string): Promise<void> {
    const claimId = crypto.randomUUID()
    const time = now()
    const claimedUntil = new Date(time.getTime() + claimMs).toISOString()
    const { numUpdatedRows } = await kysely
      .updateTable(RELEASES)
      .set({ status: "publishing", claimId, claimedUntil })
      .where("id", "=", id)
      .where(due(time.toISOString()))
      .executeTakeFirst()
    if (numUpdatedRows === 0n) return
    try {
      await releases().publish(id, null, { claimId, now: time })
    } catch (error) {
      await giveBack(id, claimId).catch(() => {}) // the claim runs out by itself
      throw error
    }
  }

  /** Back to scheduled, so it's tried again and can be changed until then. A release refuses changes while it's claimed. */
  async function giveBack(id: string, claimId: string): Promise<void> {
    await kysely
      .updateTable(RELEASES)
      .set({ status: "scheduled", claimId: null, claimedUntil: null })
      .where("id", "=", id)
      .where("status", "=", "publishing")
      .where("claimId", "=", claimId)
      .execute()
  }

  /** Publishes what is due, and says how long until the next one, if that is before the next check. */
  async function run(): Promise<number> {
    try {
      const rows = await kysely.selectFrom(RELEASES).select("id").where(due(now().toISOString())).orderBy("publishAt").orderBy("id").execute()
      let hadError = false
      for (const { id } of rows) {
        if (stopped) return pollMs
        await publish(id).catch((error) => {
          hadError = true
          report(error)
        })
      }
      const next = await kysely.selectFrom(RELEASES).select("publishAt").where("status", "=", "scheduled").orderBy("publishAt").limit(1).executeTakeFirst()
      if (hadError) return pollMs // what failed may still be due, and shouldn't be tried without a pause
      failing = false
      return next ? Math.min(pollMs, Math.max(0, Date.parse(next.publishAt) - now().getTime())) : pollMs
    } catch (error) {
      report(error)
      return pollMs
    }
  }

  let timer: NodeJS.Timeout | undefined
  let running: Promise<void> | undefined
  let again = false
  function look(): void {
    clearTimeout(timer)
    if (stopped) return
    if (running) {
      again = true // the one that is running may have looked already
      return
    }
    running = run().then((wait) => {
      running = undefined
      if (stopped) return
      const isNow = again
      again = false
      timer = setTimeout(look, isNow ? 0 : wait).unref()
    })
  }
  look()

  return {
    wake: look,
    async stop() {
      stopped = true
      clearTimeout(timer)
      await running
    },
  }
}
