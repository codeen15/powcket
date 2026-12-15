import { expect, test } from "vitest"
import { createLimiter, TRIES } from "../src/auth/limiter.ts"
import { createAuthTables } from "../src/auth/tables.ts"
import { describeEachDb } from "./databases.ts"

describeEachDb("the limiter", (open) => {
  async function setUp() {
    const db = await open()
    await createAuthTables(db)
    let now = 0
    return { db, limiter: createLimiter(db, { windowMs: 1000, now: () => now }), at: (time: number) => void (now = time) }
  }

  test("refuses after the limit, and allows again after the window", async () => {
    const { limiter, at } = await setUp()
    const take = (key: string) => limiter.take(key, 2)
    expect([await take("a"), await take("a"), await take("a")]).toEqual([true, true, false])
    expect(await take("b")).toBe(true)
    at(999)
    expect(await take("a")).toBe(false)
    at(1000) // refused tries don't make the wait longer
    expect(await take("a")).toBe(true)
    await take("a")
    await limiter.clear("a")
    expect(await take("a")).toBe(true)
  })

  // Copies of the server behind a load balancer, or one that restarted, share the database.
  test("counts are shared by every limiter on the same database", async () => {
    const { db, limiter } = await setUp()
    const other = createLimiter(db, { windowMs: 1000, now: () => 0 })
    expect([await limiter.take("a", 2), await other.take("a", 2), await limiter.take("a", 2)]).toEqual([true, true, false])
  })

  test("tries counted together are each counted", async () => {
    const { limiter } = await setUp()
    const results = await Promise.all(Array.from({ length: 20 }, () => limiter.take("a", 10)))
    expect(results.filter(Boolean)).toHaveLength(10)
  })

  test("windows that have ended are removed", async () => {
    const { db, limiter, at } = await setUp()
    for (const key of ["a", "b", "c"]) await limiter.take(key, 1)
    at(60_000)
    await limiter.take("d", 1)
    expect((await db.kysely.selectFrom(TRIES).select("key").execute()).map(({ key }) => key)).toEqual(["d"])
  })
})
