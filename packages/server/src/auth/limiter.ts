import { sql } from "kysely"
import type { Db } from "../db/open.ts"

export type Limiter = {
  /** Counts a try and returns whether it is allowed. Call it before doing the work. */
  take(key: string, limit: number): Promise<boolean>
  clear(key: string): Promise<void>
}

export const LIMIT_WINDOW_MS = 15 * 60 * 1000
/** The tries counted in each window, made by createAuthTables. */
export const TRIES = "_tries"
const SWEEP_MS = 60_000

/**
 * Limits how often something happens within a window, which starts at the first try. Counts are kept in the database,
 * so copies of the server that share it count together, and a restart doesn't start them again.
 */
export function createLimiter(db: Db, options: { windowMs?: number; now?: () => number } = {}): Limiter {
  const { windowMs = LIMIT_WINDOW_MS, now = Date.now } = options
  let sweptAt = Number.NEGATIVE_INFINITY
  const column = (name: string) => sql.ref(`${TRIES}.${name}`)
  return {
    async take(key, limit) {
      const time = now()
      if (time - sweptAt >= SWEEP_MS) {
        sweptAt = time
        await db.kysely.deleteFrom(TRIES).where("endsAt", "<=", time).execute()
      }
      // One statement, so tries that arrive together are each counted.
      const ended = sql<boolean>`${column("endsAt")} <= ${time}`
      const { count } = await db.kysely
        .insertInto(TRIES)
        .values({ key, count: 1, endsAt: time + windowMs })
        .onConflict((conflict) =>
          conflict.column("key").doUpdateSet({
            count: sql`case when ${ended} then 1 else ${column("count")} + 1 end`,
            endsAt: sql`case when ${ended} then ${time + windowMs} else ${column("endsAt")} end`,
          }),
        )
        .returning("count")
        .executeTakeFirstOrThrow()
      return Number(count) <= limit
    },
    async clear(key) {
      await db.kysely.deleteFrom(TRIES).where("key", "=", key).execute()
    },
  }
}
