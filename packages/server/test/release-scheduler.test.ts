import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { parseSchema } from "@powcket/schema/validate"
import { afterEach, beforeEach, expect, test, vi } from "vitest"
import { createAuthTables, TOKENS, USERS } from "../src/auth/tables.ts"
import type { Actor } from "../src/content/actors.ts"
import { createStore } from "../src/content/store.ts"
import { openDatabase } from "../src/db/open.ts"
import { startServer } from "../src/index.ts"
import { createReleases, type Releases } from "../src/releases/releases.ts"
import { createScheduler, type Scheduler } from "../src/releases/scheduler.ts"
import { RELEASE_ITEMS, RELEASES } from "../src/releases/tables.ts"
import { createTables, describeEachDb, type OpenDb } from "./databases.ts"
import { blog, blogSchema } from "./fixtures.ts"

const MINUTE = 60 * 1000

let cleanUps: (() => unknown)[] = []
let log: ReturnType<typeof vi.spyOn>
beforeEach(() => {
  log = vi.spyOn(console, "error").mockImplementation(() => {})
})
afterEach(async () => {
  for (const cleanUp of cleanUps.reverse()) await cleanUp()
  cleanUps = []
  vi.restoreAllMocks()
})

async function setUp(open: OpenDb) {
  const db = await open()
  await createTables(db, blog)
  await createAuthTables(db)
  // Whoever schedules a release has to be able to publish when it goes out.
  await db.kysely.insertInto(USERS).values({ id: "1", email: "ed@example.com", name: "Ed", role: "editor", passwordHash: "x", createdAt: "2030-01-01T00:00:00.000Z" }).execute()
  const events: string[] = []
  const store = createStore(db, blog, { record: async (_trx, event) => void events.push(event.event) })
  const releases = createReleases(db, blog, store)
  const clock = { now: new Date("2030-01-01T00:00:00.000Z") }
  const start = (served: Releases = releases): Scheduler => {
    const scheduler = createScheduler(db, () => served, { now: () => clock.now, pollMs: 20 })
    cleanUps.push(() => scheduler.stop())
    return scheduler
  }
  /** A release with one entry, scheduled this long after the clock. Negative for a time that has passed. */
  const scheduled = async (name: string, after: number, title: string | null = name, by: Actor = { kind: "user", id: "1" }) => {
    const { id } = await releases.create({ name }, by)
    const entry = await store.create("posts", { title })
    await releases.addItem(id, { type: "posts", id: entry.id, action: "publish" }, by)
    const at = clock.now.getTime() + after
    await releases.schedule(id, { at: new Date(at).toISOString() }, by, new Date(at - 1))
    return id
  }
  const statusOf = async (id: string) => (await releases.get(id)).status
  return { db, store, releases, events, clock, start, scheduled, statusOf }
}
const until = (check: () => unknown) => vi.waitFor(check, { timeout: 5000, interval: 10 })
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

describeEachDb("release scheduler", (open) => {
  test("a release isn't published once whoever scheduled it can't publish any more", async () => {
    const { db, releases, events, start, scheduled, statusOf } = await setUp(open)
    await db.kysely.insertInto(TOKENS).values({ id: "t1", tokenHash: "h", name: "CI", scope: "write", ending: "abcd", createdAt: "2030-01-01T00:00:00.000Z" }).execute()
    const byUser = await scheduled("Removed editor", MINUTE)
    const byToken = await scheduled("Deleted token", MINUTE, "Token", { kind: "token", id: "t1" })
    await db.kysely.deleteFrom(USERS).where("id", "=", "1").execute()
    await db.kysely.deleteFrom(TOKENS).where("id", "=", "t1").execute()
    start()
    await db.kysely.updateTable(RELEASES).set({ publishAt: "2029-12-31T23:59:00.000Z" }).execute()
    await until(async () => expect([await statusOf(byUser), await statusOf(byToken)]).toEqual(["failed", "failed"]))
    const message = "Whoever scheduled this release can't publish any more, so it wasn't published. Check it, then schedule it again."
    for (const id of [byUser, byToken]) expect((await releases.get(id)).problems).toEqual([{ type: null, entryId: null, title: null, message }])
    expect(events).toEqual([])
  })

  test("publishes a release when its time comes", async () => {
    const { releases, clock, start, scheduled, statusOf } = await setUp(open)
    const id = await scheduled("Spring", MINUTE)
    start()
    await wait(80)
    expect(await statusOf(id)).toBe("scheduled")
    clock.now = new Date(clock.now.getTime() + MINUTE)
    await until(async () => expect(await statusOf(id)).toBe("published"))
    expect(await releases.get(id)).toMatchObject({ late: false, publishedBy: null, publishedAt: clock.now.toISOString() })
  })

  test("a time that passed while nothing ran is published at start, and marked late", async () => {
    const { releases, events, start, scheduled, statusOf } = await setUp(open)
    const id = await scheduled("Spring", -10 * MINUTE)
    start()
    await until(async () => expect(await statusOf(id)).toBe("published"))
    expect(await releases.get(id)).toMatchObject({ late: true })
    expect(events).toEqual(["entry.published"])
  })

  test("two schedulers on one database publish it once", async () => {
    const { events, start, scheduled, statusOf } = await setUp(open)
    const ids = [await scheduled("A", -1), await scheduled("B", -1), await scheduled("C", -1)]
    start()
    start()
    await until(async () => expect(await Promise.all(ids.map(statusOf))).toEqual(["published", "published", "published"]))
    await wait(60)
    expect(events).toHaveLength(3)
  })

  test("takes over a claim that ran out, and leaves one that hasn't", async () => {
    const { db, clock, start, scheduled, statusOf } = await setUp(open)
    const [crashed, busy] = [await scheduled("Crashed", -1), await scheduled("Busy", -1)]
    const claim = (id: string, until: number) =>
      db.kysely
        .updateTable(RELEASES)
        .set({ status: "publishing", claimId: "other", claimedUntil: new Date(clock.now.getTime() + until).toISOString() })
        .where("id", "=", id)
        .execute()
    await claim(crashed, -1)
    await claim(busy, MINUTE)
    start()
    await until(async () => expect(await statusOf(crashed)).toBe("published"))
    expect(await statusOf(busy)).toBe("publishing")
  })

  test("a failed scheduled release is marked failed, and isn't tried again", async () => {
    const { releases, start, scheduled, statusOf } = await setUp(open)
    const publish = vi.spyOn(releases, "publish")
    const [failing, next] = [await scheduled("Failing", -2, null), await scheduled("Next", -1)]
    start()
    await until(async () => expect(await statusOf(next)).toBe("published"))
    expect(await releases.get(failing)).toMatchObject({ status: "failed", problems: [{ path: "title" }] })
    await wait(60)
    expect(publish).toHaveBeenCalledTimes(2)
  })

  test("an error doesn't stop the other releases, and is logged once", async () => {
    const { releases, start, scheduled, statusOf } = await setUp(open)
    const [broken, next] = [await scheduled("Broken", -2), await scheduled("Next", -1)]
    const { publish } = releases
    vi.spyOn(releases, "publish").mockImplementation((id, ...rest) => (id === broken ? Promise.reject(new Error("disk full")) : publish(id, ...rest)))
    start()
    await until(async () => expect(await statusOf(next)).toBe("published"))
    await wait(60)
    expect(log).toHaveBeenCalledTimes(1)
    expect(log.mock.calls[0]!.join(" ")).toContain("disk full")
  })

  test("a release that keeps running into an error can still be unscheduled or deleted", async () => {
    const { db, releases, start, scheduled, statusOf } = await setUp(open)
    const [stopped, deleted] = [await scheduled("Stopped", -2), await scheduled("Deleted", -1)]
    await db.kysely.schema.alterTable(RELEASE_ITEMS).dropColumn("publishedVersion").execute()
    start()
    await until(() => expect(log).toHaveBeenCalled())
    // Each is refused for the moment that it is being tried.
    await until(() => releases.unschedule(stopped))
    await until(() => releases.remove(deleted))
    expect(await statusOf(stopped)).toBe("open")
    await expect(releases.get(deleted)).rejects.toMatchObject({ code: "not_found" })
  })

  test("a release that ran into an error goes out once the trouble is over", async () => {
    const { db, start, scheduled, statusOf } = await setUp(open)
    const id = await scheduled("Spring", -1)
    await db.kysely.schema.alterTable(RELEASE_ITEMS).dropColumn("publishedVersion").execute()
    start()
    await until(() => expect(log).toHaveBeenCalled())
    await db.kysely.schema.alterTable(RELEASE_ITEMS).addColumn("publishedVersion", "integer").execute()
    await until(async () => expect(await statusOf(id)).toBe("published"))
  })

  test("an error doesn't give back a claim that another server has taken over", async () => {
    const { db, releases, start, scheduled } = await setUp(open)
    const id = await scheduled("Spring", -1)
    const claimedUntil = "2030-01-01T00:01:00.000Z"
    vi.spyOn(releases, "publish").mockImplementation(async () => {
      await db.kysely.updateTable(RELEASES).set({ claimId: "other", claimedUntil }).where("id", "=", id).execute()
      throw new Error("disk full")
    })
    start()
    await until(() => expect(log).toHaveBeenCalled())
    const row = await db.kysely.selectFrom(RELEASES).select(["status", "claimId", "claimedUntil"]).where("id", "=", id).executeTakeFirst()
    expect(row).toEqual({ status: "publishing", claimId: "other", claimedUntil })
  })

  test("a release that can't be claimed isn't tried without a pause", async () => {
    const { db, start, scheduled } = await setUp(open)
    await scheduled("Spring", -1)
    await db.kysely.schema.alterTable(RELEASES).dropColumn("claimId").execute()
    const looks = vi.spyOn(db.kysely, "updateTable")
    start()
    await wait(110) // a look every 20 ms
    expect(looks.mock.calls.length).toBeGreaterThan(1)
    expect(looks.mock.calls.length).toBeLessThan(8)
  })

  test("wake looks right away, for a time before the next check", async () => {
    const { db, releases, start: _start, scheduled, statusOf } = await setUp(open)
    // Reads the real clock, and would only look again after an hour.
    const scheduler = createScheduler(db, () => releases, { pollMs: 60 * MINUTE })
    cleanUps.push(() => scheduler.stop())
    await wait(50)
    const id = await scheduled("Soon", MINUTE)
    await db.kysely.updateTable(RELEASES).set({ publishAt: new Date(Date.now() + 100).toISOString() }).execute()
    scheduler.wake()
    await until(async () => expect(await statusOf(id)).toBe("published"))
  })

  test("stop waits for a publish that is running", async () => {
    const { releases, start, scheduled, statusOf } = await setUp(open)
    const id = await scheduled("Spring", -1)
    const { publish } = releases
    const started = vi.fn()
    vi.spyOn(releases, "publish").mockImplementation(async (...args) => {
      started()
      await wait(50)
      return publish(...args)
    })
    const scheduler = start()
    await until(() => expect(started).toHaveBeenCalled())
    await scheduler.stop()
    expect(await statusOf(id)).toBe("published")
  })
})

test("a server publishes what was due while it was stopped", async () => {
  const folder = await mkdtemp(join(tmpdir(), "powcket-"))
  const databaseUrl = join(folder, "data.db")
  const options = { schema: blogSchema, databaseUrl, port: 0, files: join(folder, "files") }
  await (await startServer(options)).close() // makes the tables
  const db = openDatabase(databaseUrl)
  cleanUps.push(() => rm(folder, { recursive: true, force: true }), () => db.close())
  const schema = parseSchema(blogSchema)
  const store = createStore(db, schema)
  const releases = createReleases(db, schema, store)
  await db.kysely.insertInto(USERS).values({ id: "1", email: "ed@example.com", name: "Ed", role: "editor", passwordHash: "x", createdAt: "2030-01-01T00:00:00.000Z" }).execute()
  const by = { kind: "user", id: "1" } as const
  const { id } = await releases.create({ name: "Spring" }, by)
  const entry = await store.create("posts", { title: "A" })
  await releases.addItem(id, { type: "posts", id: entry.id, action: "publish" }, by)
  const at = Date.now() - 10 * MINUTE
  await releases.schedule(id, { at: new Date(at).toISOString() }, by, new Date(at - 1))

  const server = await startServer(options)
  cleanUps.push(() => server.close())
  await until(async () => expect(await releases.get(id)).toMatchObject({ status: "published", late: true }))
  expect(await store.count("posts", {})).toBe(1)
})
