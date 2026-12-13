import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { ApiFailure } from "../src/api/client.ts"
import type { Entry } from "../src/api/content.ts"
import { type Autosave, type AutosaveOptions, createAutosave } from "../src/editor/autosave.ts"

type SaveResult = { version: number; entry: Entry }

const entry = (version: number, fields: Record<string, unknown> = {}): Entry => ({
  id: "e1",
  version,
  publishedVersion: null,
  updatedBy: null,
  createdAt: "2026-12-13T00:00:00.000Z",
  updatedAt: "2026-12-13T00:00:00.000Z",
  publishedAt: null,
  ...fields,
})

/** A save answer the test resolves or rejects when it chooses. */
function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (reason: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

const ok = (changes: Record<string, unknown>, version: number): Promise<SaveResult> =>
  Promise.resolve({ version: version + 1, entry: entry(version + 1, changes) })
const network = () => new ApiFailure("network", 0, "Could not reach the server. Check the connection, then try again.")
const slugTaken = () => new ApiFailure("conflict", 409, "slug is taken", [{ path: "slug", message: "is taken" }])
const stale = (version: number) =>
  new ApiFailure("stale", 409, "Someone else saved first", [], { version, updatedBy: { kind: "user", name: "Sam" } })

let save: ReturnType<typeof vi.fn<AutosaveOptions["save"]>>
let a: Autosave
let following: Set<string>
let known: Set<string>

function make(options: Partial<AutosaveOptions> = {}): Autosave {
  return createAutosave({
    version: 1,
    save,
    isFollowingSlug: (name) => following.has(name),
    knownFields: () => known,
    ...options,
  })
}

beforeEach(() => {
  vi.useFakeTimers()
  save = vi.fn<AutosaveOptions["save"]>(ok)
  following = new Set()
  known = new Set(["title", "body", "slug", "summary"])
  a = make()
})

afterEach(() => {
  a.dispose()
  vi.useRealTimers()
})

it("saves once, 800 ms after the last change", async () => {
  a.change("title", "A")
  await vi.advanceTimersByTimeAsync(500)
  a.change("title", "AB")
  await vi.advanceTimersByTimeAsync(799)
  expect(save).not.toHaveBeenCalled()
  expect(a.state.kind).toBe("pending")
  await vi.advanceTimersByTimeAsync(1)
  expect(save).toHaveBeenCalledWith({ title: "AB" }, 1)
  expect(save).toHaveBeenCalledTimes(1)
  expect(a.state).toMatchObject({ kind: "saved", version: 2 })
  expect(a.state.entry).toMatchObject({ title: "AB", version: 2 })
})

it("keeps changes made during a save for the next one", async () => {
  const first = deferred<SaveResult>()
  save.mockReturnValueOnce(first.promise)
  a.change("title", "A")
  await vi.advanceTimersByTimeAsync(800)
  expect(a.state.kind).toBe("saving")
  a.change("body", "x")
  await vi.advanceTimersByTimeAsync(800) // The timer ends while the first save is still out: only one at a time
  expect(save).toHaveBeenCalledTimes(1)
  first.resolve({ version: 2, entry: entry(2, { title: "A" }) })
  await vi.advanceTimersByTimeAsync(0)
  expect(save).toHaveBeenCalledTimes(2)
  expect(save).toHaveBeenLastCalledWith({ body: "x" }, 2)
  expect(a.state).toMatchObject({ kind: "saved", version: 3 })
})

it("waits out the delay of a change made during a save", async () => {
  const first = deferred<SaveResult>()
  save.mockReturnValueOnce(first.promise)
  a.change("title", "A")
  await vi.advanceTimersByTimeAsync(800)
  await vi.advanceTimersByTimeAsync(300)
  a.change("body", "x")
  first.resolve({ version: 2, entry: entry(2) })
  await vi.advanceTimersByTimeAsync(0)
  expect(a.state.kind).toBe("pending")
  await vi.advanceTimersByTimeAsync(799)
  expect(save).toHaveBeenCalledTimes(1)
  await vi.advanceTimersByTimeAsync(1)
  expect(save).toHaveBeenLastCalledWith({ body: "x" }, 2)
})

it("stops on stale and overwrites with every field changed since the last save", async () => {
  a.change("title", "A")
  await vi.advanceTimersByTimeAsync(800) // Saved: version 2
  save.mockRejectedValueOnce(stale(5))
  a.change("body", "x")
  a.change("summary", "s")
  await vi.advanceTimersByTimeAsync(800)
  expect(save).toHaveBeenLastCalledWith({ body: "x", summary: "s" }, 2)
  expect(a.state).toMatchObject({ kind: "stale", staleBy: { kind: "user", name: "Sam" } })
  expect(a.state.error?.code).toBe("stale")

  a.change("body", "xy") // Still kept, but nothing is saved until the person chooses
  await vi.advanceTimersByTimeAsync(10_000)
  expect(save).toHaveBeenCalledTimes(2)
  expect(a.state.kind).toBe("stale")
  await a.flush()
  expect(save).toHaveBeenCalledTimes(2)

  a.overwrite()
  await vi.advanceTimersByTimeAsync(0)
  expect(save).toHaveBeenCalledTimes(3)
  expect(save).toHaveBeenLastCalledWith({ body: "xy", summary: "s" }, 5) // Not title: that was saved before
  expect(a.state).toMatchObject({ kind: "saved", version: 6 })
  expect(a.state.staleBy).toBeUndefined()
  expect(a.state.error).toBeUndefined()
})

it("keeps null as who saved first when the server does not say", async () => {
  save.mockRejectedValueOnce(new ApiFailure("stale", 409, "Someone else saved first", [], { version: 3, updatedBy: null }))
  a.change("title", "A")
  await vi.advanceTimersByTimeAsync(800)
  expect(a.state.kind).toBe("stale")
  expect(a.state.staleBy).toBeNull()
})

it("retries a taken following slug with -2 up to -20", async () => {
  following.add("slug")
  save.mockRejectedValue(slugTaken())
  a.change("title", "Hello")
  a.change("slug", "hello")
  await vi.advanceTimersByTimeAsync(800)
  expect(save).toHaveBeenCalledTimes(20) // "hello", then 19 retries: -2 … -20
  expect(save.mock.calls[0]).toEqual([{ title: "Hello", slug: "hello" }, 1])
  expect(save.mock.calls[1]).toEqual([{ title: "Hello", slug: "hello-2" }, 1])
  expect(save.mock.calls[19]).toEqual([{ title: "Hello", slug: "hello-20" }, 1])
  expect(a.state.kind).toBe("failed")
  expect(a.state.error?.code).toBe("conflict")
  expect(a.state.error?.issues[0]?.path).toBe("slug")
  await vi.advanceTimersByTimeAsync(60_000)
  expect(save).toHaveBeenCalledTimes(20) // Gives up until the person does something
})

it("saves the first free slug and shows it", async () => {
  following.add("slug")
  save.mockRejectedValueOnce(slugTaken()).mockRejectedValueOnce(slugTaken())
  a.change("slug", "hello")
  await vi.advanceTimersByTimeAsync(800)
  expect(save).toHaveBeenCalledTimes(3)
  expect(save).toHaveBeenLastCalledWith({ slug: "hello-3" }, 1)
  expect(a.state).toMatchObject({ kind: "saved", version: 2 })
  expect(a.state.entry?.slug).toBe("hello-3")
})

it("restarts slug retries from a new value made during them", async () => {
  following.add("slug")
  const second = deferred<SaveResult>()
  save.mockRejectedValueOnce(slugTaken()).mockReturnValueOnce(second.promise).mockRejectedValueOnce(slugTaken())
  a.change("slug", "hello")
  await vi.advanceTimersByTimeAsync(800)
  expect(save).toHaveBeenLastCalledWith({ slug: "hello-2" }, 1)
  a.change("slug", "hello-world") // The source changed while "hello-2" was out
  second.reject(slugTaken())
  await vi.advanceTimersByTimeAsync(0)
  expect(save.mock.calls[2]).toEqual([{ slug: "hello-world" }, 1])
  expect(save.mock.calls[3]).toEqual([{ slug: "hello-world-2" }, 1])
  expect(save).toHaveBeenCalledTimes(4)
  expect(a.state.entry?.slug).toBe("hello-world-2")
})

it("never changes a slug the person typed", async () => {
  save.mockRejectedValueOnce(slugTaken())
  a.change("slug", "hello")
  await vi.advanceTimersByTimeAsync(800)
  expect(save).toHaveBeenCalledTimes(1)
  expect(a.state.kind).toBe("failed")
  expect(a.state.error?.issues[0]?.path).toBe("slug")
  await vi.advanceTimersByTimeAsync(60_000)
  expect(save).toHaveBeenCalledTimes(1)
  a.retry() // The slug is still there to save, unchanged
  await vi.advanceTimersByTimeAsync(0)
  expect(save).toHaveBeenLastCalledWith({ slug: "hello" }, 1)
})

it("drops fields the schema no longer has and says which", async () => {
  known = new Set(["title"])
  save.mockRejectedValueOnce(
    new ApiFailure("invalid", 422, "Some values are not valid", [
      { path: "subtitle", message: 'there is no field named "subtitle"' },
      { path: "body.0.x", message: 'there is no field named "body"' },
    ]),
  )
  a.change("title", "A")
  a.change("subtitle", "B")
  a.change("body", [{ x: 1 }])
  await vi.advanceTimersByTimeAsync(800)
  expect(save).toHaveBeenCalledTimes(2)
  expect(save).toHaveBeenLastCalledWith({ title: "A" }, 1)
  expect(a.state).toMatchObject({ kind: "saved", version: 2, dropped: ["subtitle", "body"] })

  save.mockRejectedValueOnce(
    new ApiFailure("invalid", 422, "Some values are not valid", [{ path: "subtitle", message: 'there is no field named "subtitle"' }]),
  )
  a.change("subtitle", "C") // Nothing else to save: no second request
  await vi.advanceTimersByTimeAsync(800)
  expect(save).toHaveBeenCalledTimes(3)
  expect(a.state).toMatchObject({ kind: "saved", version: 2, dropped: ["subtitle", "body"] })
})

it("drops a field from an overwrite once the schema no longer has it", async () => {
  save.mockRejectedValueOnce(stale(4))
  a.change("title", "A")
  a.change("summary", "s")
  await vi.advanceTimersByTimeAsync(800)
  known = new Set(["title"])
  save.mockRejectedValueOnce(
    new ApiFailure("invalid", 422, "Some values are not valid", [{ path: "summary", message: 'there is no field named "summary"' }]),
  )
  a.overwrite()
  await vi.advanceTimersByTimeAsync(0)
  expect(save).toHaveBeenLastCalledWith({ title: "A" }, 4)
  expect(a.state).toMatchObject({ kind: "saved", version: 5, dropped: ["summary"] })
})

it("shows a value the server refuses and tries again on the next change", async () => {
  const invalid = new ApiFailure("invalid", 422, "Some values are not valid", [{ path: "title", message: "is required" }])
  save.mockRejectedValueOnce(invalid)
  a.change("title", "")
  a.change("body", "x")
  await vi.advanceTimersByTimeAsync(800)
  expect(a.state.kind).toBe("failed")
  expect(a.state.error).toBe(invalid)
  await vi.advanceTimersByTimeAsync(60_000)
  expect(save).toHaveBeenCalledTimes(1)
  a.change("title", "T")
  await vi.advanceTimersByTimeAsync(800)
  expect(save).toHaveBeenLastCalledWith({ title: "T", body: "x" }, 1)
  expect(a.state.kind).toBe("saved")
})

it("keeps everything when logged out and resumes after retry", async () => {
  const listener = vi.fn()
  a.subscribe(listener)
  save.mockRejectedValueOnce(new ApiFailure("unauthorized", 401, "Log in again"))
  a.change("title", "A")
  await vi.advanceTimersByTimeAsync(800)
  expect(a.state.kind).toBe("loggedOut")
  expect(a.state.error?.code).toBe("unauthorized")
  expect(listener).toHaveBeenLastCalledWith(a.state)

  a.change("body", "x") // Kept, not sent while the session is gone
  await vi.advanceTimersByTimeAsync(60_000)
  expect(save).toHaveBeenCalledTimes(1)
  expect(a.state.kind).toBe("loggedOut")
  await a.flush()
  expect(save).toHaveBeenCalledTimes(1)

  a.retry()
  await vi.advanceTimersByTimeAsync(0)
  expect(save).toHaveBeenLastCalledWith({ title: "A", body: "x" }, 1)
  expect(a.state).toMatchObject({ kind: "saved", version: 2 })
  expect(a.state.error).toBeUndefined()
})

it("retries network failures after 2, 4 and 8 seconds, then waits for Retry", async () => {
  save.mockRejectedValue(network())
  a.change("title", "A")
  await vi.advanceTimersByTimeAsync(800)
  expect(save).toHaveBeenCalledTimes(1)
  expect(a.state.kind).toBe("failed")
  expect(a.state.error?.code).toBe("network")

  await vi.advanceTimersByTimeAsync(1999)
  expect(save).toHaveBeenCalledTimes(1)
  await vi.advanceTimersByTimeAsync(1)
  expect(save).toHaveBeenCalledTimes(2)
  await vi.advanceTimersByTimeAsync(3999)
  expect(save).toHaveBeenCalledTimes(2)
  await vi.advanceTimersByTimeAsync(1)
  expect(save).toHaveBeenCalledTimes(3)
  await vi.advanceTimersByTimeAsync(7999)
  expect(save).toHaveBeenCalledTimes(3)
  await vi.advanceTimersByTimeAsync(1)
  expect(save).toHaveBeenCalledTimes(4)
  await vi.advanceTimersByTimeAsync(60_000)
  expect(save).toHaveBeenCalledTimes(4)
  expect(a.state.kind).toBe("failed")

  save.mockImplementation(ok)
  a.retry()
  await vi.advanceTimersByTimeAsync(0)
  expect(save).toHaveBeenCalledTimes(5)
  expect(save).toHaveBeenLastCalledWith({ title: "A" }, 1)
  expect(a.state).toMatchObject({ kind: "saved", version: 2 })
})

it("treats an answer it does not understand like an unreachable server", async () => {
  save.mockRejectedValueOnce(new ApiFailure("unexpected", 502, "The server sent an answer the admin does not understand (502)"))
  a.change("title", "A")
  await vi.advanceTimersByTimeAsync(800)
  expect(a.state.kind).toBe("failed")
  await vi.advanceTimersByTimeAsync(2000)
  expect(save).toHaveBeenCalledTimes(2)
  expect(a.state.kind).toBe("saved")
})

it("saves 800 ms after a change made while waiting to retry", async () => {
  save.mockRejectedValueOnce(network())
  a.change("title", "A")
  await vi.advanceTimersByTimeAsync(800)
  await vi.advanceTimersByTimeAsync(1000)
  a.change("body", "x")
  expect(a.state.kind).toBe("pending")
  await vi.advanceTimersByTimeAsync(799)
  expect(save).toHaveBeenCalledTimes(1)
  await vi.advanceTimersByTimeAsync(1)
  expect(save).toHaveBeenLastCalledWith({ title: "A", body: "x" }, 1)
  await vi.advanceTimersByTimeAsync(10_000)
  expect(save).toHaveBeenCalledTimes(2) // The old wait was cancelled
})

it("flush sends pending changes at once", async () => {
  a.change("title", "A")
  await a.flush()
  expect(save).toHaveBeenCalledWith({ title: "A" }, 1)
  expect(a.state.kind).toBe("saved")
  await vi.advanceTimersByTimeAsync(800)
  expect(save).toHaveBeenCalledTimes(1)
  await a.flush() // Nothing pending: nothing sent
  expect(save).toHaveBeenCalledTimes(1)
})

it("flush waits for a save in flight, then sends what came after", async () => {
  const first = deferred<SaveResult>()
  save.mockReturnValueOnce(first.promise)
  a.change("title", "A")
  await vi.advanceTimersByTimeAsync(800)
  a.change("body", "x")
  let done = false
  const flushed = a.flush().then(() => {
    done = true
  })
  await vi.advanceTimersByTimeAsync(0)
  expect(done).toBe(false)
  expect(save).toHaveBeenCalledTimes(1)
  first.resolve({ version: 2, entry: entry(2) })
  await flushed
  expect(save).toHaveBeenCalledTimes(2)
  expect(save).toHaveBeenLastCalledWith({ body: "x" }, 2)
  expect(a.state.kind).toBe("saved")
})

it("flush stops at a failure without waiting for the retry", async () => {
  save.mockRejectedValue(network())
  a.change("title", "A")
  await a.flush()
  expect(a.state.kind).toBe("failed")
  expect(save).toHaveBeenCalledTimes(1)
})

it("creates a new entry with its first save, then saves it", async () => {
  const create = vi.fn<NonNullable<AutosaveOptions["create"]>>(async (values) => ({
    id: "new-1",
    version: 1,
    entry: { ...entry(1, values), id: "new-1" },
  }))
  a.dispose()
  a = make({ version: 0, create })
  const creating = deferred<{ id: string; version: number; entry: Entry }>()
  create.mockReturnValueOnce(creating.promise)
  a.change("title", "A")
  a.change("body", "x")
  await vi.advanceTimersByTimeAsync(800)
  expect(create).toHaveBeenCalledWith({ title: "A", body: "x" })
  expect(save).not.toHaveBeenCalled()
  expect(a.state.id).toBeUndefined()
  a.change("summary", "s") // Made before the entry exists: saved once it does
  creating.resolve({ id: "new-1", version: 1, entry: { ...entry(1), id: "new-1" } })
  await vi.advanceTimersByTimeAsync(800)
  expect(a.state.id).toBe("new-1")
  expect(create).toHaveBeenCalledTimes(1)
  expect(save).toHaveBeenCalledWith({ summary: "s" }, 1)
  expect(a.state).toMatchObject({ kind: "saved", version: 2 })
})

it("saves a singleton that does not exist yet from version 0", async () => {
  a.dispose()
  a = make({ version: 0 })
  expect(a.state).toMatchObject({ kind: "saved", version: 0 })
  a.change("title", "A")
  await vi.advanceTimersByTimeAsync(800)
  expect(save).toHaveBeenCalledWith({ title: "A" }, 0)
})

it("tells subscribers about every change of state, until they unsubscribe", async () => {
  const listener = vi.fn()
  const unsubscribe = a.subscribe(listener)
  a.change("title", "A")
  await vi.advanceTimersByTimeAsync(800)
  expect(listener.mock.calls.map(([state]) => state.kind)).toEqual(["pending", "saving", "saved"])
  unsubscribe()
  a.change("title", "B")
  await vi.advanceTimersByTimeAsync(800)
  expect(listener).toHaveBeenCalledTimes(3)
})

it("leaves nothing running once disposed", async () => {
  a.change("title", "A")
  a.dispose()
  await vi.advanceTimersByTimeAsync(10_000)
  expect(save).not.toHaveBeenCalled()
  expect(vi.getTimerCount()).toBe(0)
})

it("starts nothing after a save that ends once disposed", async () => {
  const first = deferred<SaveResult>()
  save.mockReturnValueOnce(first.promise)
  a.change("title", "A")
  await vi.advanceTimersByTimeAsync(800)
  a.change("body", "x")
  const flushed = a.flush()
  a.dispose()
  await flushed // Resolves at once, without waiting for the answer
  first.reject(network())
  await vi.advanceTimersByTimeAsync(10_000)
  expect(save).toHaveBeenCalledTimes(1)
  expect(vi.getTimerCount()).toBe(0)
})

it("a change made during a save that fails with invalid is saved 800 ms later", async () => {
  const first = deferred<SaveResult>()
  save.mockReturnValueOnce(first.promise)
  a.change("title", "")
  await vi.advanceTimersByTimeAsync(800)
  a.change("title", "fixed")
  first.reject(new ApiFailure("invalid", 422, "Some values are not valid", [{ path: "title", message: "is required" }]))
  await vi.advanceTimersByTimeAsync(0)
  expect(a.state.kind).toBe("failed") // The refused value is shown until the next save starts
  expect(a.state.error?.code).toBe("invalid")
  await vi.advanceTimersByTimeAsync(800)
  expect(save.mock.calls).toEqual([
    [{ title: "" }, 1],
    [{ title: "fixed" }, 1],
  ])
  expect(a.state).toMatchObject({ kind: "saved", version: 2 })
})

it("a change made during a save refused for a typed slug is saved too", async () => {
  const first = deferred<SaveResult>()
  save.mockReturnValueOnce(first.promise)
  a.change("slug", "hello")
  await vi.advanceTimersByTimeAsync(800)
  a.change("slug", "hello-there")
  first.reject(slugTaken())
  await vi.advanceTimersByTimeAsync(800)
  expect(save).toHaveBeenLastCalledWith({ slug: "hello-there" }, 1)
  expect(a.state.kind).toBe("saved")
})

it("does not number a following slug when another unique field is taken", async () => {
  following.add("slug")
  save.mockRejectedValueOnce(new ApiFailure("conflict", 409, "sku is taken", [{ path: "sku", message: "is taken" }]))
  a.change("slug", "hello")
  a.change("sku", "A1")
  await vi.advanceTimersByTimeAsync(800)
  expect(save).toHaveBeenCalledTimes(1)
  expect(a.state.kind).toBe("failed")
  expect(a.state.error?.issues[0]?.path).toBe("sku")
  await vi.advanceTimersByTimeAsync(60_000)
  expect(save).toHaveBeenCalledTimes(1)
})

it("keeps saving when a subscriber throws", async () => {
  const report = vi.spyOn(console, "error").mockImplementation(() => {})
  a.subscribe((state) => {
    if (state.kind === "saving") throw new Error("listener broke")
  })
  const calm = vi.fn()
  a.subscribe(calm)
  a.change("title", "A")
  await vi.advanceTimersByTimeAsync(800)
  expect(save).toHaveBeenCalledWith({ title: "A" }, 1)
  expect(a.state).toMatchObject({ kind: "saved", version: 2 })
  expect(calm.mock.calls.map(([state]) => state.kind)).toEqual(["pending", "saving", "saved"]) // The others still hear
  expect(report).toHaveBeenCalled()

  a.change("body", "x")
  await expect(a.flush()).resolves.toBeUndefined()
  expect(save).toHaveBeenLastCalledWith({ body: "x" }, 2)
  expect(a.state.kind).toBe("saved")
  report.mockRestore()
})

it("flush tries at once while waiting to retry, and resolves after that try", async () => {
  save.mockRejectedValue(network())
  a.change("title", "A")
  await vi.advanceTimersByTimeAsync(800)
  expect(save).toHaveBeenCalledTimes(1)
  await a.flush() // Fails again: resolves without waiting out the next delay
  expect(save).toHaveBeenCalledTimes(2)
  expect(a.state.kind).toBe("failed")

  save.mockImplementation(ok)
  await a.flush()
  expect(save).toHaveBeenCalledTimes(3)
  expect(save).toHaveBeenLastCalledWith({ title: "A" }, 1)
  expect(a.state.kind).toBe("saved")
})

it("sends once when flush is called twice at the same time", async () => {
  a.change("title", "A")
  await Promise.all([a.flush(), a.flush()])
  expect(save).toHaveBeenCalledTimes(1)
  expect(save).toHaveBeenCalledWith({ title: "A" }, 1)
  expect(a.state.kind).toBe("saved")
})
