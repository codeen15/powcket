import { defineSchema } from "@powcket/schema"
import { mkdtemp, rm } from "node:fs/promises"
import { createServer, type ServerResponse } from "node:http"
import type { AddressInfo } from "node:net"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, beforeEach, expect, test, vi } from "vitest"
import { readWebhook } from "../../sdk/src/webhooks.ts"
import { WEBHOOK_EVENTS, WEBHOOKS } from "../src/auth/tables.ts"
import type { SchemaFileLink } from "../src/schema-control.ts"
import { startServer, type ServerOptions } from "../src/server.ts"
import { addEvent } from "../src/webhooks/events.ts"
import { openApp, send } from "./access.ts"
import { describeEachDb, type OpenDb } from "./databases.ts"

const schema = defineSchema({
  collections: { news: { id: "c_news", fields: { title: { id: "f_title", type: "text", required: true } } } },
})

let cleanUps: (() => unknown)[] = []
beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => {})
  vi.spyOn(console, "log").mockImplementation(() => {})
})
afterEach(async () => {
  for (const cleanUp of cleanUps.reverse()) await cleanUp()
  cleanUps = []
  vi.restoreAllMocks()
})

async function setUp(open: OpenDb) {
  const db = await open()
  const opened = await openApp(db, schema)
  const call = (method: string, path: string, body?: unknown) => send(opened.app, method, `webhooks${path}`, { cookie: opened.cookies.owner, body })
  const add = async (change: object = {}) => (await call("POST", "", { name: "Site", url: "https://www.example.com/hook", ...change })).body.data
  const waiting = async () => Number((await db.kysely.selectFrom(WEBHOOK_EVENTS).select((eb) => eb.fn.countAll().as("n")).executeTakeFirstOrThrow()).n)
  const record = (id: string) => addEvent(db.kysely, [id], { event: "file.updated", file: { id: "f" } })
  return { ...opened, db, call, add, waiting, record }
}

describeEachDb("webhook api", (open) => {
  for (const how of ["another address", "off and on"])
    test(`a webhook that starts again during a try (${how}) doesn't get that try's failure`, async () => {
      const { db, call, add, record } = await setUp(open)
      let fail = () => {}
      let asked = 0
      const site = createServer((_, response: ServerResponse) => {
        asked++
        fail = () => response.writeHead(500).end()
      })
      await new Promise<void>((resolve) => site.listen(0, "127.0.0.1", resolve))
      cleanUps.push(() => (site.closeAllConnections(), site.close()))
      const { webhook } = await add({ url: `http://127.0.0.1:${(site.address() as AddressInfo).port}/old` })
      const before = { attempts: 5, problem: "it answered 500", failingSince: new Date().toISOString() }
      await db.kysely.updateTable(WEBHOOKS).set(before).where("id", "=", webhook.id).execute()
      await record(webhook.id)
      const trying = call("POST", `/${webhook.id}/retry`)
      await vi.waitFor(() => expect(asked).toBe(1))
      for (const change of how === "off and on" ? [{ enabled: false }, { enabled: true }] : [{ url: "https://www.example.com/new" }])
        expect((await call("PATCH", `/${webhook.id}`, change)).status).toBe(200)
      fail()
      await trying
      const [now] = (await call("GET", "")).body.data
      expect(now).toMatchObject({ problem: null, failingSince: null, nextAttemptAt: null })
    })

  test("adds, lists, changes and deletes a webhook", async () => {
    const { call, add, record } = await setUp(open)
    expect((await call("GET", "")).body.data).toEqual([])
    const made = await call("POST", "", { name: " Site ", url: "https://www.example.com/hook?key=1" })
    expect(made.status).toBe(201)
    const { webhook, secret } = made.body.data
    expect(secret).toMatch(/^whsec_/)
    expect(webhook).toEqual({
      id: expect.any(String),
      name: "Site",
      url: "https://www.example.com/hook?key=1",
      enabled: true,
      createdAt: expect.any(String),
      lastSentAt: null,
      failingSince: null,
      problem: null,
      nextAttemptAt: null,
      droppedAt: null,
      waiting: 0,
      skipped: false,
    })
    await new Promise((resolve) => setTimeout(resolve, 5))
    const second = (await add({ name: "Two" })).webhook
    await record(webhook.id)
    await record(webhook.id)
    const list = await call("GET", "")
    expect(list.body.data).toEqual([{ ...webhook, waiting: 2 }, second])
    expect(list.text).not.toContain("whsec_")

    const changed = await call("PATCH", `/${webhook.id}`, { name: "Website" })
    expect(changed.body.data).toEqual({ ...webhook, name: "Website", waiting: 2 })
    const again = (await call("POST", `/${webhook.id}/secret`)).body.data
    expect(again.webhook.id).toBe(webhook.id)
    expect(again.secret).toMatch(/^whsec_/)
    expect(again.secret).not.toBe(secret)
    expect((await call("DELETE", `/${webhook.id}`)).body.data).toBeNull()
    expect((await call("GET", "")).body.data).toEqual([second])
  })

  test("refuses what can't work", async () => {
    const { call, add } = await setUp(open)
    const good = { name: "Site", url: "http://10.0.0.5:8080/hook" }
    expect((await call("POST", "", good)).status).toBe(201)
    const wrong: [object | null, string][] = [
      [{ ...good, name: "" }, "name"],
      [{ ...good, name: "  " }, "name"],
      [{ ...good, name: "x".repeat(61) }, "name"],
      [{ url: good.url }, "name"],
      [{ ...good, url: "www.example.com" }, "url"],
      [{ ...good, url: "ftp://www.example.com" }, "url"],
      [{ ...good, url: "https://ann:secret@www.example.com" }, "url"],
      [{ ...good, url: `https://www.example.com/${"x".repeat(2000)}` }, "url"],
      [{ ...good, url: 5 }, "url"],
      [{ ...good, secret: "mine" }, "secret"],
      [{ ...good, enabled: true }, "enabled"],
      [null, "input"],
    ]
    for (const [body, path] of wrong) {
      const { status, body: answer } = await call("POST", "", body)
      expect([body, status, answer.error.issues[0].path]).toEqual([body, 422, path])
    }
    const { webhook } = await add()
    for (const [body, path] of [[{ enabled: 1 }, "enabled"], [{ name: "" }, "name"], [{ url: "x" }, "url"], [{ id: "x" }, "id"]] as const) {
      const { status, body: answer } = await call("PATCH", `/${webhook.id}`, body)
      expect([body, status, answer.error.issues[0].path]).toEqual([body, 422, path])
    }
    for (const [method, path, body] of [["PATCH", "", { name: "x" }], ["DELETE", ""], ["POST", "/secret"], ["POST", "/test"], ["POST", "/retry"]] as const)
      expect([method, path, (await call(method, `/nope${path}`, body)).status]).toEqual([method, path, 404])
  })

  test("off or deleted, nothing is kept for it", async () => {
    const { call, add, waiting, record } = await setUp(open)
    const [one, two] = [(await add()).webhook.id, (await add()).webhook.id]
    await record(one)
    await record(two)
    expect((await call("PATCH", `/${one}`, { enabled: false })).body.data).toMatchObject({ enabled: false, waiting: 0 })
    expect(await waiting()).toBe(1)
    expect((await call("PATCH", `/${one}`, { enabled: true })).body.data).toMatchObject({ enabled: true, waiting: 0 })
    await call("DELETE", `/${two}`)
    expect(await waiting()).toBe(0)
  })

  test("a new address starts without the old one's failures", async () => {
    const { call, add, record, db } = await setUp(open)
    const { id } = (await add()).webhook
    await record(id)
    const at = "2026-01-01T00:00:00.000Z"
    const failing = { problem: "it answered 500", failingSince: at, nextAttemptAt: at }
    const fail = () => db.kysely.updateTable(WEBHOOKS).set({ ...failing, attempts: 3 }).execute()
    await fail()
    expect((await call("PATCH", `/${id}`, { name: "New", url: "https://www.example.com/hook" })).body.data).toMatchObject(failing) // the same address
    expect((await call("PATCH", `/${id}`, { url: "https://www.example.com/new" })).body.data).toMatchObject({ problem: null, failingSince: null, nextAttemptAt: null, waiting: 1 })
    await fail()
    expect((await call("PATCH", `/${id}`, { enabled: false })).body.data).toMatchObject({ problem: null, failingSince: null })
  })
})

// With a real server from here on.

async function website(answer: (response: ServerResponse) => unknown = (response) => response.end()) {
  const requests: Request[] = []
  const server = createServer(async (incoming, response) => {
    const chunks: Buffer[] = []
    for await (const chunk of incoming) chunks.push(chunk)
    requests.push(new Request("http://localhost/", { method: "POST", headers: incoming.headers as Record<string, string>, body: Buffer.concat(chunks) }))
    await answer(response)
  })
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))
  cleanUps.push(() => {
    server.closeAllConnections()
    server.close()
  })
  return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/`, requests }
}

async function running(more: Partial<ServerOptions> = {}) {
  const folder = await mkdtemp(join(tmpdir(), "powcket-hooks-"))
  cleanUps.push(() => rm(folder, { recursive: true, force: true }))
  let server!: Awaited<ReturnType<typeof startServer>>
  let isOpen = false
  const start = async () => {
    server = await startServer({ schema, databaseUrl: join(folder, "data.db"), port: 0, webhookMs: 50, ...more })
    isOpen = true
  }
  const stop = async () => {
    if (isOpen) await server.close()
    isOpen = false
  }
  await start()
  cleanUps.push(stop)
  const { session } = await server.auth.join({ code: server.setupCode!, email: "ann@example.com", name: "Ann", password: "correct horse" })
  const api = async (method: string, path: string, body?: unknown) => {
    const headers = { cookie: `powcket_session=${session}`, origin: server.url, "content-type": "application/json" }
    const answer = await fetch(`${server.url}/api/${path}`, { method, headers, ...(body !== undefined && { body: JSON.stringify(body) }) })
    return ((await answer.json()) as { data: any }).data
  }
  const publish = async (title: string) => {
    const { id } = await api("POST", "content/news", { title })
    await api("POST", `content/news/${id}/publish`)
    return id as string
  }
  return { api, publish, start, stop }
}

/** What a failure on the server's own network says. These websites are on this computer. */
const QUIET = "it didn't accept the request. Its address is on the server's own network, so powcket doesn't say more."

test("publishing over the API reaches the website, without waiting for it", async () => {
  const site = await website((response) => void setTimeout(() => response.end(), 300))
  const { api, publish } = await running()
  const { webhook, secret } = await api("POST", "webhooks", { name: "Site", url: site.url })
  const before = Date.now()
  const id = await publish("Hi")
  expect(Date.now() - before).toBeLessThan(300)
  await vi.waitFor(() => expect(site.requests).toHaveLength(1), 5000)
  expect(await readWebhook(site.requests[0]!, secret)).toMatchObject([{ event: "entry.published", type: "news", entry: { id } }])
  await vi.waitFor(async () => expect((await api("GET", "webhooks"))[0]).toMatchObject({ id: webhook.id, waiting: 0, lastSentAt: expect.any(String) }), 5000)
})

test("what a website missed arrives after a restart, once", async () => {
  let isDown = true
  const site = await website((response) => response.writeHead(isDown ? 503 : 200).end())
  const { api, publish, start, stop } = await running()
  const { webhook } = await api("POST", "webhooks", { name: "Site", url: site.url })
  const id = await publish("Hi")
  await vi.waitFor(async () => expect((await api("GET", "webhooks"))[0]).toMatchObject({ problem: QUIET, waiting: 1 }), 5000)
  await stop()
  isDown = false
  site.requests.length = 0
  await start()
  expect(await api("POST", `webhooks/${webhook.id}/retry`)).toMatchObject({ problem: null, waiting: 0, failingSince: null })
  await new Promise((resolve) => setTimeout(resolve, 150))
  expect(site.requests).toHaveLength(1)
  expect((await site.requests[0]!.json()).events).toMatchObject([{ entry: { id } }])
})

test("Send test says whether it arrived", async () => {
  let status = 200
  const site = await website((response) => response.writeHead(status).end())
  const { api } = await running()
  const { webhook } = await api("POST", "webhooks", { name: "Site", url: site.url })
  expect(await api("POST", `webhooks/${webhook.id}/test`)).toEqual({ problem: null })
  status = 404
  // The website is on this computer, which a test mustn't tell more about.
  expect(await api("POST", `webhooks/${webhook.id}/test`)).toEqual({ problem: QUIET })
})

test("in dev only this computer is called", async () => {
  const schemaFile: SchemaFileLink = { path: "nowhere.ts", exclusive: (work) => work(), appliedText: () => "", pendingText: () => null, wrote() {} }
  const site = await website()
  const { api, publish } = await running({ schemaFile })
  const remote = (await api("POST", "webhooks", { name: "Live", url: "https://www.example.com/" })).webhook
  const local = (await api("POST", "webhooks", { name: "Mine", url: site.url })).webhook
  expect([remote.skipped, local.skipped]).toEqual([true, false])
  expect(await api("POST", `webhooks/${remote.id}/test`)).toEqual({ problem: "powcket dev only calls this computer" })
  await publish("Hi")
  await vi.waitFor(() => expect(site.requests).toHaveLength(1), 5000)
  expect((await api("GET", "webhooks"))[0]).toMatchObject({ waiting: 1, problem: null })
})
