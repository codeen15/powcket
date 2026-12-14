import { afterEach, expect, test, vi } from "vitest"
import { onUnauthorized } from "../src/api/client.ts"
import { sendFile, type MediaItem } from "../src/api/files.ts"
import { createUploadQueue } from "../src/media/uploads.ts"
import { mediaItem, mockFetch } from "./fetch.ts"

afterEach(() => {
  onUnauthorized(null)
  vi.unstubAllGlobals()
})

const named = (name: string, size = 3) => new File([new Uint8Array(size)], name, { type: "image/png" })
const settle = () => new Promise((resolve) => setTimeout(resolve))

/** A queue whose uploads are finished by the test. */
function manual(preview: (file: File) => Promise<Blob | null> = async () => null) {
  const sent: { name: string; signal: AbortSignal; onProgress(share: number): void; done(item?: Partial<MediaItem>): void; fail(error: Error): void }[] = []
  const queue = createUploadQueue(
    (file, { signal, onProgress }) =>
      new Promise((resolve, reject) => {
        sent.push({ name: file.name, signal, onProgress, done: (item) => resolve(mediaItem({ name: file.name, ...item })), fail: reject })
      }),
    preview,
  )
  return { queue, sent }
}

test("sends three at a time, in order", async () => {
  const { queue, sent } = manual()
  const promises = queue.add(["a", "b", "c", "d", "e"].map((name) => named(name)))
  expect(sent.map((s) => s.name)).toEqual(["a", "b", "c"])
  expect(queue.getSnapshot().map((u) => u.state)).toEqual(["sending", "sending", "sending", "waiting", "waiting"])
  sent[1]!.done()
  expect((await promises[1]!).name).toBe("b")
  expect(sent.map((s) => s.name)).toEqual(["a", "b", "c", "d"])
  sent[0]!.fail(new Error("no"))
  await settle()
  expect(sent.map((s) => s.name)).toEqual(["a", "b", "c", "d", "e"])
})

test("reports progress, and removes an upload from the list when it's done", async () => {
  const { queue, sent } = manual()
  const changed = vi.fn()
  const stop = queue.subscribe(changed)
  const [promise] = queue.add([named("a.png")])
  const before = queue.getSnapshot()
  sent[0]!.onProgress(0.5)
  expect(queue.getSnapshot()).toMatchObject([{ name: "a.png", state: "sending", progress: 0.5, error: null }])
  expect(queue.getSnapshot()).not.toBe(before)
  expect(queue.getSnapshot()).toBe(queue.getSnapshot())
  sent[0]!.done()
  await promise
  expect(queue.getSnapshot()).toEqual([])
  stop()
  const calls = changed.mock.calls.length
  queue.add([named("b")])
  expect(changed).toHaveBeenCalledTimes(calls)
})

test("a failed upload keeps its place and its error, and retry settles the same promise", async () => {
  const { queue, sent } = manual()
  const [first] = queue.add([named("a"), named("b")])
  sent[0]!.fail(new Error("It broke"))
  await settle()
  expect(queue.getSnapshot()).toMatchObject([{ name: "a", state: "failed", error: "It broke" }, { name: "b", state: "sending", error: null }])
  queue.retry(queue.getSnapshot()[0]!.key)
  expect(queue.getSnapshot()[0]).toMatchObject({ state: "sending", progress: 0, error: null })
  sent[2]!.done({ id: "again" })
  expect((await first!).id).toBe("again")
})

test("a preview is sent, and one that fails doesn't fail the upload", async () => {
  const mock = mockFetch({ "PUT /api/files/f1/thumbnail": { data: mediaItem({ thumbnailPath: "/files/f1/_thumb.webp" }) } })
  const good = manual(async () => new Blob(["x"], { type: "image/webp" }))
  const [withPreview] = good.queue.add([named("a")])
  good.sent[0]!.done()
  expect((await withPreview!).thumbnailPath).toBe("/files/f1/_thumb.webp")
  expect(mock).toHaveBeenCalledTimes(1)

  const bad = manual(() => Promise.reject(new Error("no canvas")))
  const [without] = bad.queue.add([named("a")])
  bad.sent[0]!.done()
  expect((await without!).thumbnailPath).toBeNull()

  mockFetch({ "PUT /api/files/f1/thumbnail": { status: 503, error: { code: "storage_failed", message: "x" } } })
  const refused = manual(async () => new Blob(["x"]))
  const [still] = refused.queue.add([named("a")])
  refused.sent[0]!.done()
  expect((await still!).id).toBe("f1")
})

test("cancelling stops the request", async () => {
  const { queue, sent } = manual()
  const promises = queue.add(["a", "b", "c", "d"].map((name) => named(name)))
  const [a, , , d] = queue.getSnapshot()
  queue.dismiss(d!.key)
  await expect(promises[3]).rejects.toMatchObject({ name: "AbortError" })
  queue.dismiss(a!.key)
  expect(sent[0]!.signal.aborted).toBe(true)
  await expect(promises[0]).rejects.toMatchObject({ name: "AbortError" })
  expect(queue.getSnapshot().map((u) => u.name)).toEqual(["b", "c"])
  sent[0]!.done() // too late to matter
  await settle()
  expect(queue.getSnapshot().map((u) => u.name)).toEqual(["b", "c"])
})

class FakeRequest {
  static last: FakeRequest
  upload: { onprogress?: (event: object) => void } = {}
  status = 0
  responseText = ""
  opened: unknown[] = []
  body: unknown
  aborted = false
  onload?: () => void
  onerror?: () => void
  onabort?: () => void
  constructor() {
    FakeRequest.last = this
  }
  open(...args: unknown[]) {
    this.opened = args
  }
  setRequestHeader() {}
  send(body: unknown) {
    this.body = body
  }
  abort() {
    this.aborted = true
    this.onabort?.()
  }
  answer(status: number, body: string) {
    this.status = status
    this.responseText = body
    this.onload?.()
  }
}
const start = async (file: File, onProgress = vi.fn(), signal = new AbortController().signal) => {
  vi.stubGlobal("XMLHttpRequest", FakeRequest)
  const promise = sendFile(file, { signal, onProgress })
  promise.catch(() => {})
  await settle()
  return { promise, request: FakeRequest.last }
}
const listed = { "GET /api/files": { data: { files: [], total: 0, maxUpload: 50 * 1024 * 1024 } } }

test("sends the file itself with its name, and reads the answer like other requests", async () => {
  mockFetch(listed)
  const onProgress = vi.fn()
  const file = named("Café & tea.png")
  const { promise, request } = await start(file, onProgress)
  expect(request.opened).toEqual(["POST", `/api/files?name=${encodeURIComponent("Café & tea.png")}`])
  expect(request.body).toBe(file)
  request.upload.onprogress!({ lengthComputable: true, loaded: 1, total: 4 })
  expect(onProgress).toHaveBeenCalledWith(0.25)
  request.answer(201, JSON.stringify({ data: mediaItem() }))
  expect(await promise).toEqual(mediaItem())

  const gone = vi.fn()
  onUnauthorized(gone)
  const ended = await start(file)
  ended.request.answer(401, JSON.stringify({ error: { code: "unauthorized", message: "Log in first" } }))
  await expect(ended.promise).rejects.toMatchObject({ code: "unauthorized", status: 401, message: "Log in first" })
  expect(gone).toHaveBeenCalledTimes(1)

  const proxy = await start(file)
  proxy.request.answer(502, "<html>")
  await expect(proxy.promise).rejects.toMatchObject({ code: "unexpected", status: 502 })
  const large = await start(file)
  large.request.answer(413, "<html>")
  await expect(large.promise).rejects.toMatchObject({ status: 413, message: expect.stringContaining("larger than the server accepts") })

  const stop = new AbortController()
  const cancelled = await start(file, vi.fn(), stop.signal)
  stop.abort()
  expect(cancelled.request.aborted).toBe(true)
  await expect(cancelled.promise).rejects.toMatchObject({ name: "AbortError" })
})

test("a broken connection says why, by asking the server", async () => {
  // A server that refuses an upload early closes the connection, and then the browser can't read its answer.
  mockFetch(listed)
  const gone = vi.fn()
  onUnauthorized(gone)
  const stopped = await start(named("a.png"))
  stopped.request.onerror!()
  await expect(stopped.promise).rejects.toMatchObject({ code: "interrupted", message: expect.stringContaining("stopped") })
  expect(gone).not.toHaveBeenCalled()

  const ended = await start(named("a.png"))
  mockFetch({ "GET /api/files": { status: 401, error: { code: "unauthorized", message: "Log in first" } } })
  ended.request.onerror!()
  await expect(ended.promise).rejects.toMatchObject({ code: "unauthorized", message: "Log in first" })
  expect(gone).toHaveBeenCalledTimes(1)

  const offline = await start(named("a.png"))
  vi.stubGlobal("fetch", () => Promise.reject(new TypeError("Failed to fetch")))
  offline.request.onerror!()
  await expect(offline.promise).rejects.toMatchObject({ code: "network" })
})

test("a file over the limit shows the server's message, without being sent", async () => {
  // The server closes the connection on a file it refuses, and then the browser can't read why.
  mockFetch({ "GET /api/files": { data: { files: [], total: 0, maxUpload: 1024 * 1024 } } })
  vi.resetModules()
  const fresh = await import("../src/api/files.ts")
  const request = vi.fn()
  vi.stubGlobal("XMLHttpRequest", request)
  const send = fresh.sendFile(named("big.png", 1024 * 1024 + 1), { signal: new AbortController().signal, onProgress: vi.fn() })
  await expect(send).rejects.toMatchObject({ code: "too_large", message: "The file is larger than 1 MB" })
  expect(request).not.toHaveBeenCalled()
})
