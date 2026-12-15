import { createServer, type IncomingMessage, type ServerResponse } from "node:http"
import type { AddressInfo } from "node:net"
import { afterEach, beforeEach, expect, test, vi } from "vitest"
import { readWebhook } from "../../sdk/src/webhooks.ts"
import { createAuthTables, WEBHOOK_EVENTS, WEBHOOKS } from "../src/auth/tables.ts"
import type { Db } from "../src/db/open.ts"
import { addEvent } from "../src/webhooks/events.ts"
import { placeOf } from "../src/webhooks/request.ts"
import { createSender, type Sender } from "../src/webhooks/sender.ts"
import { newWebhookSecret, signWebhook } from "../src/webhooks/sign.ts"
import { describeEachDb, type OpenDb } from "./databases.ts"

const SECOND = 1000
const MINUTE = 60 * SECOND
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR
const SECRET = newWebhookSecret()

let cleanUps: (() => unknown)[] = []
let log: ReturnType<typeof vi.spyOn>
beforeEach(() => {
  log = vi.spyOn(console, "error").mockImplementation(() => {})
  vi.spyOn(console, "log").mockImplementation(() => {})
})
afterEach(async () => {
  for (const cleanUp of cleanUps.reverse()) await cleanUp()
  cleanUps = []
  vi.restoreAllMocks()
})

type Received = { request: Request; events: any[] }

/** A website that gets webhooks. `answer` says what it does with each. */
async function website(answer: (response: ServerResponse, count: number) => unknown = (response) => response.end()) {
  const received: Received[] = []
  const server = createServer(async (incoming: IncomingMessage, response) => {
    const chunks: Buffer[] = []
    for await (const chunk of incoming) chunks.push(chunk)
    const request = new Request("http://localhost/", { method: "POST", headers: incoming.headers as Record<string, string>, body: Buffer.concat(chunks) })
    received.push({ request, events: (await request.clone().json()).events })
    await answer(response, received.length)
  })
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))
  const close = () => {
    server.closeAllConnections()
    server.close()
  }
  cleanUps.push(close)
  return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/hook?key=private`, received, close }
}

async function setUp(open: OpenDb, url: string, options: Partial<Parameters<typeof createSender>[1]> = {}) {
  const db = await open()
  await createAuthTables(db)
  const clock = { ahead: 0 }
  const now = () => new Date(Date.now() + clock.ahead)
  const start = (more: typeof options = {}): Sender => {
    const sender = createSender(db, { localOnly: false, now, pauseMs: 30, pollMs: 50, ...options, ...more })
    cleanUps.push(() => sender.stop())
    return sender
  }
  await addWebhook(db, "w1", url)
  return { db, clock, start }
}
const addWebhook = (db: Db, id: string, url: string) =>
  db.kysely.insertInto(WEBHOOKS).values({ id, name: `Hook ${id}`, url, secret: SECRET, enabled: 1, createdAt: "2026-01-01T00:00:00.000Z", attempts: 0 }).execute()
const record = (db: Db, type: string, webhookId = "w1") =>
  addEvent(db.kysely, [webhookId], { event: "entry.updated", kind: "collection", type, entry: { id: "1", slug: null } })
const webhook = (db: Db, id = "w1") => db.kysely.selectFrom(WEBHOOKS).selectAll().where("id", "=", id).executeTakeFirstOrThrow()
const waiting = async (db: Db) => (await db.kysely.selectFrom(WEBHOOK_EVENTS).selectAll().orderBy("id").execute()).map((row) => JSON.parse(row.data).type)
const typesOf = (received: Received[]) => received.map(({ events }) => events.map((event) => event.type))
const until = (check: () => unknown) => vi.waitFor(check, { timeout: 5000, interval: 10 })
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

test("addresses are on the internet, on the server's own network, or never called", () => {
  const places = (addresses: string[]) => addresses.map((address) => [address, placeOf(address)])
  const at = (addresses: string[], place: string) => addresses.map((address) => [address, place])
  const outside = ["93.184.216.34", "8.8.8.8", "2606:4700::1111", "172.32.0.1"]
  const inside = ["127.0.0.1", "127.8.9.1", "10.1.2.3", "172.16.0.1", "172.31.255.1", "192.168.1.1", "100.64.0.1", "::1", "fc00::1", "fd12::1", "::ffff:10.0.0.1"]
  const never = ["169.254.169.254", "169.254.0.1", "0.0.0.0", "0.1.2.3", "::", "fe80::1", "::ffff:169.254.169.254", "::ffff:a9fe:a9fe"]
  expect(places([...outside, ...inside, ...never])).toEqual([...at(outside, "outside"), ...at(inside, "inside"), ...at(never, "never")])
})

test("signs as the Standard Webhooks specification does", () => {
  const signature = signWebhook("whsec_MfKQ9r8GKYqrTwjUPD8ILPZIo2LaLaSw", "msg_p5jXN8AQM9LWM0D4loKWxJek", 1614265330, '{"test": 2432232314}')
  expect(signature).toBe("v1,g0hM9SsE+OTPJTGt/tmIKtSyZlE3uFJELVlNIOLJ1OE=")
  expect(newWebhookSecret()).toMatch(/^whsec_[A-Za-z0-9+/]{43}=$/)
})

describeEachDb("webhook sender", (open) => {
  test("sends what happened within the pause in one signed request", async () => {
    const site = await website()
    const { db, start } = await setUp(open, site.url, { pollMs: HOUR, pauseMs: 100 })
    const sender = start()
    for (const type of ["a", "b", "c"]) {
      await record(db, type)
      sender.wake()
    }
    await until(async () => expect(await waiting(db)).toEqual([]))
    expect(typesOf(site.received)).toEqual([["a", "b", "c"]])
    const { request, events } = site.received[0]!
    expect(request.headers.get("content-type")).toBe("application/json")
    expect(request.headers.get("webhook-id")).toMatch(/^msg_\w+$/)
    expect(await readWebhook(request, SECRET)).toEqual(events)
    await until(async () => expect(await webhook(db)).toMatchObject({ lastSentAt: expect.any(String), problem: null, claimedUntil: null }))
  })

  test("sends at most 100 events at once, and what an earlier server left", async () => {
    const site = await website()
    const { db, start } = await setUp(open, site.url)
    for (let n = 0; n < 150; n++) await record(db, String(n))
    start()
    await until(() => expect(site.received).toHaveLength(2))
    expect(typesOf(site.received).map((types) => types.length)).toEqual([100, 50])
    expect(typesOf(site.received).flat()).toEqual(Array.from({ length: 150 }, (_, n) => String(n)))
  })

  test("keeps what wasn't accepted, and tries again with longer pauses", async () => {
    let status = 500
    const site = await website((response) => response.writeHead(status).end("private details"))
    const { db, start, clock } = await setUp(open, site.url, { pollMs: 10, localOnly: true })
    await record(db, "a")
    start()
    let since: string | undefined
    for (const [n, pause] of [10 * SECOND, MINUTE, 5 * MINUTE, 30 * MINUTE, 2 * HOUR, 6 * HOUR, 6 * HOUR].entries()) {
      await until(async () => expect(await webhook(db)).toMatchObject({ attempts: n + 1, claimedUntil: null }))
      const row = await webhook(db)
      expect(row).toMatchObject({ problem: "it answered 500", lastSentAt: null })
      expect(row.failingSince).toBe((since ??= row.failingSince))
      const late = Date.now() + clock.ahead + pause - Date.parse(row.nextAttemptAt)
      expect(late).toBeGreaterThanOrEqual(0)
      expect(late).toBeLessThan(5 * SECOND)
      await wait(30)
      expect(site.received).toHaveLength(n + 1) // not before its time
      if (n === 6) status = 204
      clock.ahead += pause
    }
    await until(async () => expect(await waiting(db)).toEqual([]))
    expect(await webhook(db)).toMatchObject({ attempts: 0, problem: null, failingSince: null, nextAttemptAt: null, lastSentAt: expect.any(String) })
    expect(new Set(site.received.map(({ request }) => request.headers.get("webhook-id"))).size).toBe(1)
    // Once for all seven, by name, and without the address, which can be a secret.
    expect(log.mock.calls.flat()).toEqual(['The webhook "Hook w1" failed: it answered 500. powcket tries again by itself.'])
  })

  // On this computer, as in powcket dev. On the server's own network it says less, see below.
  test("says what went wrong", async () => {
    const elsewhere = await website()
    const cases: [string, (response: ServerResponse) => unknown][] = [
      ["it sent the request to another address", (response) => response.writeHead(302, { location: elsewhere.url }).end()],
      ["it didn't answer within 0.2 seconds", () => {}],
      ["it couldn't be reached", (response) => response.destroy()],
    ]
    for (const [problem, answer] of cases) {
      const site = await website(answer)
      const { db, start } = await setUp(open, site.url, { timeoutMs: 200, localOnly: true })
      await record(db, "a")
      const sender = start()
      await until(async () => expect((await webhook(db)).problem).toBe(problem))
      expect(await sender.test("w1")).toBe(problem)
      expect(await waiting(db)).toEqual(["a"])
      await sender.stop()
    }
    expect(elsewhere.received).toEqual([])
  })

  test("nothing listening is a failure too", async () => {
    const site = await website()
    site.close()
    const { db, start } = await setUp(open, site.url, { localOnly: true })
    await record(db, "a")
    start()
    await until(async () => expect((await webhook(db)).problem).toBe("it couldn't be reached"))
  })

  // Websites that use a library for Standard Webhooks skip a request with an id that they have seen.
  test("a request with more events than the failed one has another id", async () => {
    const site = await website((response, count) => response.writeHead(count === 1 ? 500 : 204).end())
    const { db, start } = await setUp(open, site.url)
    await record(db, "a")
    const sender = start()
    await until(async () => expect(await webhook(db)).toMatchObject({ attempts: 1, claimedUntil: null }))
    await record(db, "b")
    await sender.sendNow("w1")
    expect(typesOf(site.received)).toEqual([["a"], ["a", "b"]])
    const [first, second] = site.received.map(({ request }) => request.headers.get("webhook-id"))
    expect(first).not.toBe(second)
  })

  test("what happens during a request is sent after it", async () => {
    let finish = () => {}
    const site = await website((response, count) => (count === 1 ? new Promise<void>((resolve) => (finish = () => resolve(void response.end()))) : response.end()))
    const { db, start } = await setUp(open, site.url, { pollMs: HOUR })
    const sender = start()
    await record(db, "a")
    sender.wake()
    await until(() => expect(site.received).toHaveLength(1))
    await record(db, "b")
    sender.wake()
    await wait(60)
    expect(site.received).toHaveLength(1)
    finish()
    await until(async () => expect(await waiting(db)).toEqual([]))
    expect(typesOf(site.received)).toEqual([["a"], ["b"]])
  })

  test("two servers don't send the same thing twice", async () => {
    const site = await website((response) => setTimeout(() => response.end(), 20))
    const { db, start } = await setUp(open, site.url, { pollMs: 5 })
    start()
    start()
    for (let n = 0; n < 10; n++) {
      await record(db, String(n))
      await wait(10)
    }
    await until(async () => expect(await waiting(db)).toEqual([]))
    await wait(50)
    expect(typesOf(site.received).flat()).toEqual(Array.from({ length: 10 }, (_, n) => String(n)))
  })

  test("takes over from a server that crashed while sending, after a minute", async () => {
    const site = await website()
    const { db, start, clock } = await setUp(open, site.url, { pollMs: 10 })
    await record(db, "a")
    await db.kysely.updateTable(WEBHOOKS).set({ claimedUntil: new Date(Date.now() + MINUTE).toISOString() }).execute()
    start()
    await wait(80)
    expect(site.received).toEqual([])
    clock.ahead = MINUTE + SECOND
    await until(() => expect(typesOf(site.received)).toEqual([["a"]]))
  })

  test("stopping ends a request without counting it as a failure", async () => {
    const site = await website(() => {})
    const { db, start } = await setUp(open, site.url)
    await record(db, "a")
    const sender = start()
    await until(() => expect(site.received).toHaveLength(1))
    const before = Date.now()
    await sender.stop()
    expect(Date.now() - before).toBeLessThan(1000)
    expect(await webhook(db)).toMatchObject({ attempts: 0, problem: null, claimedUntil: null })
    expect(await waiting(db)).toEqual(["a"])
  })

  test("gives up on events after three days, and says so", async () => {
    const site = await website()
    const { db, start } = await setUp(open, site.url)
    await record(db, "old")
    await db.kysely.updateTable(WEBHOOK_EVENTS).set({ createdAt: new Date(Date.now() - 3 * DAY - MINUTE).toISOString() }).execute()
    await record(db, "new")
    start()
    await until(() => expect(typesOf(site.received)).toEqual([["new"]]))
    expect((await webhook(db)).droppedAt).toEqual(expect.any(String))
  })

  test("a website that is down doesn't hold up another", async () => {
    const [slow, fast] = [await website(() => {}), await website()]
    const { db, start } = await setUp(open, slow.url)
    await addWebhook(db, "w2", fast.url)
    await record(db, "a")
    await record(db, "a", "w2")
    start()
    await until(() => expect(typesOf(fast.received)).toEqual([["a"]]))
    expect(slow.received).toHaveLength(1)
  })

  test("only calls this computer in dev", async () => {
    const site = await website((response) => setTimeout(() => response.end(), 100))
    const { db, start } = await setUp(open, "https://www.example.com/hook", { localOnly: true })
    await addWebhook(db, "w2", site.url)
    await record(db, "remote")
    await record(db, "local", "w2")
    const sender = start()
    await until(() => expect(typesOf(site.received)).toEqual([["local"]]))
    await sender.sendNow("w1")
    expect(await sender.test("w1")).toBe("powcket dev only calls this computer")
    // Only removed once the website has answered, which is after it received the request.
    await until(async () => expect(await waiting(db)).toEqual(["remote"]))
    expect((await webhook(db)).problem).toBeNull()
  })

  // A test would otherwise say which addresses and ports on the server's network answer.
  test("on the server's own network, says only that it went wrong", async () => {
    const quiet = "it didn't accept the request. Its address is on the server's own network, so powcket doesn't say more."
    const answers: ((response: ServerResponse) => unknown)[] = [(response) => response.writeHead(500).end(), () => {}, (response) => response.destroy()]
    const closed = await website()
    closed.close()
    const sites = [...(await Promise.all(answers.map((answer) => website(answer)))).map(({ url }) => url), closed.url, closed.url.replace("127.0.0.1", "localhost")]
    for (const url of sites) {
      const { db, start } = await setUp(open, url, { timeoutMs: 200 })
      const sender = start()
      expect([url, await sender.test("w1")]).toEqual([url, quiet])
      await sender.stop()
    }
    const fine = await website()
    const { start } = await setUp(open, fine.url)
    expect(await start().test("w1")).toBeNull()
  })

  test("never calls link-local or unspecified addresses", async () => {
    const site = await website()
    const port = new URL(site.url).port
    const never = "powcket doesn't call link-local addresses, such as 169.254.169.254, where a cloud keeps the server's secrets."
    for (const url of ["http://169.254.169.254/latest/meta-data", "http://[::ffff:a9fe:a9fe]/", `http://0.0.0.0:${port}/`, `http://[::]:${port}/`, "http://[fe80::1]/"]) {
      const { db, start } = await setUp(open, url)
      await record(db, "a")
      const sender = start()
      expect([url, await sender.test("w1")]).toEqual([url, never])
      await until(async () => expect((await webhook(db)).problem).toBe(never))
      await sender.stop()
    }
    expect(site.received).toEqual([])
  })

  test("sends now when asked, and a test on its own", async () => {
    const site = await website((response, count) => response.writeHead(count === 1 ? 500 : 200).end())
    const { db, start } = await setUp(open, site.url, { pollMs: HOUR })
    await record(db, "a")
    const sender = start()
    await until(async () => expect(await webhook(db)).toMatchObject({ attempts: 1, claimedUntil: null }))
    expect(await sender.test("w1")).toBeNull()
    expect(site.received[1]!.events).toEqual([{ id: expect.any(String), at: expect.any(String), event: "test" }])
    expect(await readWebhook(site.received[1]!.request, SECRET)).toHaveLength(1)
    expect((await webhook(db)).attempts).toBe(1)
    await sender.sendNow("w1")
    expect(typesOf(site.received)[2]).toEqual(["a"])
    expect(await waiting(db)).toEqual([])
    await expect(sender.test("nope")).rejects.toMatchObject({ code: "not_found" })
  })

  test("clears out events of a webhook that is gone or off", async () => {
    const site = await website()
    const { db, start } = await setUp(open, site.url)
    await record(db, "a", "gone")
    start()
    await until(async () => expect(await waiting(db)).toEqual([]))
    expect(site.received).toEqual([])
  })
})
