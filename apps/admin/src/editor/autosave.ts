import type { UpdatedBy } from "@powcket/schema"
import { ApiFailure } from "../api/client.ts"
import type { Entry } from "../api/content.ts"

export type AutosaveOptions = {
  /** The version the editor loaded. A singleton that does not exist yet uses 0. */
  version: number
  /** Saves the changed fields, based on `version`. */
  save(changes: Record<string, unknown>, version: number): Promise<{ version: number; entry: Entry }>
  /** Makes a new entry from everything pending. Without it, every save calls `save`. */
  create?(values: Record<string, unknown>): Promise<{ id: string; version: number; entry: Entry }>
  delayMs?: number
  retryDelaysMs?: number[]
  /** Whether this field is a slug that still follows its source, so a taken value may get a number. */
  isFollowingSlug(name: string): boolean
  /** The fields the schema has now. */
  knownFields(): ReadonlySet<string>
}

export type AutosaveState = {
  kind: "saved" | "pending" | "saving" | "failed" | "stale" | "loggedOut"
  version: number
  /** Set once `create` has made the entry. */
  id?: string
  /** The entry as the last successful save left it, with anything the server changed (such as a numbered slug). */
  entry?: Entry
  error?: ApiFailure
  /** Who saved the newer version, when the state is stale. */
  staleBy?: UpdatedBy | null
  /** Fields that were not saved because the schema no longer has them. */
  dropped?: string[]
}

export type Autosave = {
  readonly state: AutosaveState
  change(name: string, value: unknown): void
  /**
   * Saves now, after any save in flight. A save waiting to retry is tried at once.
   * Resolves once nothing is pending, or saving has stopped on a failure. Never rejects.
   */
  flush(): Promise<void>
  /** Saves again after a failure or a new login. */
  retry(): void
  /** After a stale save: saves every field changed since the last successful save, over the newer version. */
  overwrite(): void
  subscribe(listener: (state: AutosaveState) => void): () => void
  /** Stops all timers. Nothing starts after this. */
  dispose(): void
}

const DELAY_MS = 800
const RETRY_DELAYS_MS = [2000, 4000, 8000]
const LAST_SLUG_NUMBER = 20

type Kind = AutosaveState["kind"]
type SlugRetry = { field: string; base: string; n: number }

const stopped = (kind: Kind) => kind === "failed" || kind === "stale" || kind === "loggedOut"
const asFailure = (error: unknown) =>
  error instanceof ApiFailure ? error : new ApiFailure("unexpected", 0, error instanceof Error ? error.message : String(error))
/** The field an issue is about: its path starts with the field name. */
const fieldOf = (path: string) => path.split(".")[0] ?? ""

export function createAutosave(options: AutosaveOptions): Autosave {
  const delayMs = options.delayMs ?? DELAY_MS
  const retryDelaysMs = options.retryDelaysMs ?? RETRY_DELAYS_MS

  /** Changes not yet sent, or sent by a save that failed. */
  const pending = new Map<string, unknown>()
  /** Fields changed since the last successful save, with their current values. */
  const unsaved = new Map<string, unknown>()
  const dropped: string[] = []

  let kind: Kind = "saved"
  let version = options.version
  let id: string | undefined
  let entry: Entry | undefined
  let error: ApiFailure | undefined
  let staleBy: UpdatedBy | null | undefined
  let staleVersion = 0
  let state: AutosaveState = { kind, version }

  let timer: ReturnType<typeof setTimeout> | null = null
  let inFlight: Promise<void> | null = null
  /** Start the next save as soon as this one ends: a numbered slug, or the rest after dropping fields. */
  let again = false
  let retriesDone = 0
  let slugRetry: SlugRetry | null = null
  let disposed = false
  let onDispose = () => {}
  const disposal = new Promise<void>((resolve) => {
    onDispose = resolve
  })
  const listeners = new Set<(state: AutosaveState) => void>()

  function publish(next: Kind) {
    kind = next
    if (!stopped(kind)) error = undefined
    if (kind !== "stale") staleBy = undefined
    state = { kind, version }
    if (id !== undefined) state.id = id
    if (entry !== undefined) state.entry = entry
    if (error !== undefined) state.error = error
    if (staleBy !== undefined) state.staleBy = staleBy
    if (dropped.length > 0) state.dropped = [...dropped]
    for (const listener of [...listeners]) {
      try {
        listener(state)
      } catch (thrown) {
        console.error(thrown) // A broken listener must not stop saving
      }
    }
  }

  function clearTimer() {
    if (timer !== null) clearTimeout(timer)
    timer = null
  }

  function wait(ms: number) {
    clearTimer()
    timer = setTimeout(() => {
      timer = null
      if (inFlight === null) start() // Otherwise the save in flight starts the next one when it ends
    }, ms)
  }

  function start() {
    if (disposed || inFlight !== null) return
    clearTimer()
    if (pending.size === 0) {
      if (kind !== "saved") publish("saved")
      return
    }
    inFlight = attempt()
      .catch((thrown: unknown) => console.error(thrown))
      .then(() => {
        inFlight = null
        if (disposed) return
        if (again) {
          again = false
          start()
        } else if (!stopped(kind) && pending.size > 0 && timer === null) start()
      })
  }

  async function attempt(): Promise<void> {
    const batch = new Map(pending)
    pending.clear()
    const body = Object.fromEntries(batch)
    if (slugRetry && batch.has(slugRetry.field)) body[slugRetry.field] = `${slugRetry.base}-${slugRetry.n}`
    publish("saving")

    const creating = id === undefined && options.create !== undefined
    let result: { id?: string; version: number; entry: Entry }
    try {
      result = creating && options.create ? await options.create(body) : await options.save(body, version)
    } catch (thrown) {
      if (disposed) return
      const changedDuring = new Set(pending.keys())
      // Put the batch back, under anything changed since it was sent.
      for (const [name, value] of batch) if (!pending.has(name)) pending.set(name, value)
      return failed(asFailure(thrown), batch, changedDuring)
    }
    if (disposed) return
    if (creating) id = result.id
    version = result.version
    entry = result.entry
    slugRetry = null
    retriesDone = 0
    // What changed during the save is all that is unsaved now.
    for (const name of [...unsaved.keys()]) if (!pending.has(name)) unsaved.delete(name)
    publish(pending.size > 0 ? "pending" : "saved")
  }

  function failed(failure: ApiFailure, batch: Map<string, unknown>, changedDuring: Set<string>) {
    error = failure
    switch (failure.code) {
      case "unauthorized":
        clearTimer()
        slugRetry = null
        return publish("loggedOut")
      case "stale":
        clearTimer()
        slugRetry = null
        staleVersion = typeof failure.extra.version === "number" ? failure.extra.version : version
        staleBy = (failure.extra.updatedBy as UpdatedBy | null | undefined) ?? null
        return publish("stale")
      case "conflict":
        return conflict(failure, batch, changedDuring)
      case "invalid":
        return invalid(failure, batch, changedDuring)
      case "network":
      case "unexpected":
        slugRetry = null
        if (changedDuring.size > 0) wait(delayMs)
        else if (retriesDone < retryDelaysMs.length) wait(retryDelaysMs[retriesDone++] ?? 0)
        else clearTimer()
        return publish("failed")
      default:
        return stop(changedDuring)
    }
  }

  /** Stops on a failure that a retry of the same values would not fix. A change made during the save still gets its own save. */
  function stop(changedDuring: Set<string>) {
    slugRetry = null
    if (changedDuring.size > 0) wait(delayMs)
    else clearTimer()
    publish("failed")
  }

  function conflict(failure: ApiFailure, batch: Map<string, unknown>, changedDuring: Set<string>) {
    const field = fieldOf(failure.issues[0]?.path ?? "")
    if (!batch.has(field) || !options.isFollowingSlug(field)) return stop(changedDuring)
    if (changedDuring.has(field)) {
      // The source made a new slug while this one was out: start again from the new value.
      slugRetry = null
      again = true
      return publish("pending")
    }
    const n = slugRetry ? slugRetry.n + 1 : 2
    if (n > LAST_SLUG_NUMBER) return stop(changedDuring)
    slugRetry = { field, base: String(batch.get(field)), n }
    again = true
    publish("pending")
  }

  function invalid(failure: ApiFailure, batch: Map<string, unknown>, changedDuring: Set<string>) {
    const known = options.knownFields()
    const gone = new Set(failure.issues.map((issue) => fieldOf(issue.path)).filter((name) => name !== "" && !known.has(name) && batch.has(name)))
    if (gone.size === 0) return stop(changedDuring)
    for (const name of gone) {
      pending.delete(name)
      unsaved.delete(name)
      if (!dropped.includes(name)) dropped.push(name)
      if (slugRetry?.field === name) slugRetry = null
    }
    if (pending.size === 0) return publish("saved")
    again = true
    publish("pending")
  }

  return {
    get state() {
      return state
    },

    change(name, value) {
      if (disposed) return
      pending.set(name, value)
      unsaved.set(name, value)
      if (kind === "stale" || kind === "loggedOut") return // Kept until the person chooses what happens
      retriesDone = 0
      wait(delayMs)
      if (inFlight === null && kind !== "pending") publish("pending")
    },

    async flush() {
      let sent = false
      while (!disposed) {
        if (inFlight !== null) {
          await Promise.race([inFlight, disposal])
          continue
        }
        if (pending.size === 0 || kind === "stale" || kind === "loggedOut") return
        // After a failure, a save waiting to retry (or to send a newer change) goes now, unless this flush already sent one.
        // A failure with nothing scheduled waits for the person.
        if (kind === "failed" && (timer === null || sent)) return
        sent = true
        start()
      }
    },

    retry() {
      if (disposed || (kind !== "failed" && kind !== "loggedOut")) return
      retriesDone = 0
      clearTimer()
      start()
    },

    overwrite() {
      if (disposed || kind !== "stale") return
      version = staleVersion
      for (const [name, value] of unsaved) if (!pending.has(name)) pending.set(name, value)
      start()
    },

    subscribe(listener) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },

    dispose() {
      disposed = true
      clearTimer()
      listeners.clear()
      onDispose()
    },
  }
}
