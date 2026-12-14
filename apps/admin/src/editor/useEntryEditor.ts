import { useQueryClient } from "@tanstack/react-query"
import type { EntityDef, SchemaDef, UpdatedBy } from "@powcket/schema"
import { useEffect, useMemo, useRef, useState } from "react"
import { ApiFailure, claimUnauthorized, type Issue } from "../api/client.ts"
import {
  createEntry,
  deleteEntry,
  getEntry,
  getSingleton,
  publishEntry,
  saveEntry,
  unpublishEntry,
  type Entry,
  type Target,
  type User,
} from "../api/content.ts"
import { authQuery, schemaQuery } from "../api/queries.ts"
import { stripRemovedFields } from "../blocks/blocks.ts"
import { pendingUploads } from "../media/uploads.ts"
import { followsSource, slugify } from "../fields/slug.ts"
import { labelOf } from "../schema/label.ts"
import { refreshSchema, useSchema } from "../schema/useSchema.ts"
import { createAutosave, type Autosave, type AutosaveState } from "./autosave.ts"

/** What the editor opens: an entry, a singleton, or a new entry of a collection that is made on the first change. */
export type EditorTarget = Target | { kind: "new"; collection: string }

/** Who saved a newer version, and which version that is. `from` says whether a save or a publish found it. */
export type Banner = { by: UpdatedBy | null; version: number; from: "save" | "publish" }

export type Phase = "loading" | "ready" | "missing" | "error"
export type Busy = "publish" | "unpublish" | "delete" | "reload" | null

export type EntryEditor = {
  phase: Phase
  /** Why the entry could not be loaded. */
  loadError: string | null
  entity: EntityDef | undefined
  /** The entry as the server last described it (status, dates, version). Null for a new entry or an unsaved singleton. */
  entry: Entry | null
  /** The values as edited, by field name. Inputs get back exactly what they sent. */
  values: Record<string, unknown>
  /** Changes when every input must start again from `values` (after a reload or an overwrite). */
  formKey: number
  state: AutosaveState
  /** Fields that were not saved because the schema no longer has them, in words: "Summary", or "Hero: Subtitle" for a block's field. */
  dropped: string[]
  banner: Banner | null
  /** What is wrong with each field, in words, from a publish or a save the server refused. */
  issues: Record<string, string[]>
  /** The fields a publish was refused for, each with what is wrong. */
  publishIssues: Record<string, string[]>
  /** The session ended while there were changes to save. */
  sessionEnded: boolean
  busy: Busy
  /** A publish, unpublish, delete or reload that failed for another reason than the ones shown elsewhere. */
  actionError: string | null
  following: ReadonlySet<string>
  setFollowing(name: string, following: boolean): void
  change(name: string, value: unknown): void
  publish(): Promise<void>
  unpublish(): Promise<void>
  /** Deletes the entry. Resolves to true once it is gone, so the screen can go back to the list. */
  remove(): Promise<boolean>
  /** Loads the entry again, dropping every change not saved. */
  reload(): Promise<void>
  /** Asks the server which version is live, after a release may have changed that. Keeps every value as it is. */
  refreshPublished(): Promise<void>
  /** After a stale save: saves this person's changes over the newer version, then shows the result. */
  overwrite(): Promise<void>
  retry(): void
  /** After logging in again: forgets the ended session and saves what is waiting. */
  loggedIn(user: User): void
  flush(): Promise<void>
  /** True when changes are waiting and saving has stopped (failed, stale or logged out). */
  stuck(): boolean
  /** True while the screen is leaving on purpose (after a delete), so nothing should hold it back. */
  leaving(): boolean
  /** The entry's id, as soon as the server has given one. */
  id(): string | undefined
}

/** Keys every draft entry has besides its fields. They are not values the person edits. */
const SYSTEM = ["id", "version", "publishedVersion", "updatedBy", "createdAt", "updatedAt", "publishedAt"] as const

/** Browsers refuse a request that outlives the page when its body is over 64 KB, so a larger save is not sent that way. */
const KEEPALIVE_LIMIT = 60_000

const stopped = (kind: AutosaveState["kind"]) => kind === "failed" || kind === "stale" || kind === "loggedOut"
const fieldOf = (path: string) => path.split(".")[0] ?? ""
const UNKNOWN_FIELD = /there is no field named/

function valuesOf(entry: Entry | null): Record<string, unknown> {
  if (!entry) return {}
  const values: Record<string, unknown> = { ...entry }
  for (const key of SYSTEM) delete values[key]
  return values
}

function metaOf(entry: Partial<Entry>): Partial<Entry> {
  const meta: Partial<Entry> = {}
  for (const key of SYSTEM) if (key in entry) (meta as Record<string, unknown>)[key] = entry[key]
  return meta
}

/** Equal values, ignoring key order, with null and a missing value counted as the same. */
function same(a: unknown, b: unknown): boolean {
  if ((a === null || a === undefined) && (b === null || b === undefined)) return true
  if (a === b) return true
  if (typeof a !== "object" || typeof b !== "object" || a === null || b === null) return false
  if (Array.isArray(a) !== Array.isArray(b)) return false
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((item, i) => same(item, b[i]))
  const left = a as Record<string, unknown>
  const right = b as Record<string, unknown>
  const keys = new Set([...Object.keys(left), ...Object.keys(right)])
  for (const key of keys) if (!same(left[key], right[key])) return false
  return true
}

const INDEX = /^\d+$/

/** What a server issue says, as the end of a sentence: "needs a value before publishing" or the message itself. */
const said = (message: string) => (message === "is required" ? "needs a value before publishing" : message)

/**
 * An issue inside a blocks field (`body.2.title`), named by the block's place, its type and the inner field:
 * "Block 3 (Hero), Title: needs a value before publishing." The type is read from `items`, the list the issue is about.
 */
function blockIssue(path: string[], message: string, items: unknown, blocks: SchemaDef["blocks"]): string {
  const [, index, ...rest] = path
  const n = Number(index)
  const item = Array.isArray(items) ? (items[n] as { type?: unknown } | undefined) : undefined
  const type = typeof item?.type === "string" ? item.type : undefined
  const def = type === undefined ? undefined : blocks?.[type]
  const block = type === undefined ? `Block ${n + 1}` : `Block ${n + 1} (${labelOf(type, def)})`
  const inner = rest.length > 0 ? `, ${rest.map((name) => labelOf(name, def?.fields[name])).join(", ")}` : ""
  return `${block}${inner}: ${said(message)}.`
}

/**
 * Server issues in words for the person, by the field they are about. An issue inside a block also names the block,
 * so `entity` (which fields are blocks), `values` (which block is at each place) and `schema` (what the blocks are
 * called) are needed for those.
 */
export function issuesByField(
  issues: Issue[],
  entity?: EntityDef,
  values: Record<string, unknown> = {},
  schema?: SchemaDef,
): Record<string, string[]> {
  const byField: Record<string, string[]> = {}
  for (const issue of issues) {
    const path = issue.path.split(".")
    const field = path[0] ?? ""
    const inBlock = entity?.fields[field]?.type === "blocks" && path.length > 1 && INDEX.test(path[1] ?? "")
    // A field the schema no longer has is dropped and named in its own notice. A block's field is not dropped that way, so it is shown.
    if (!field || (!inBlock && UNKNOWN_FIELD.test(issue.message))) continue
    let words: string
    if (inBlock) words = blockIssue(path, issue.message, values[field], schema?.blocks)
    else words = issue.message === "is required" ? "Needs a value before publishing." : `This field ${issue.message}.`
    const list = (byField[field] ??= [])
    if (!list.includes(words)) list.push(words)
  }
  return byField
}

/** Publish issues, and the issues of a save the server refused, together for the fields to show. */
function withSaveIssues(
  publishIssues: Record<string, string[]>,
  state: AutosaveState,
  entity: EntityDef | undefined,
  values: Record<string, unknown>,
  schema: SchemaDef | undefined,
): Record<string, string[]> {
  if (state.kind !== "failed" || state.error?.code !== "invalid") return publishIssues
  const all: Record<string, string[]> = { ...publishIssues }
  for (const [field, words] of Object.entries(issuesByField(state.error.issues, entity, values, schema))) all[field] = [...(all[field] ?? []), ...words]
  return all
}

/**
 * Slugs that start out following their source: a new or empty slug that may follow, or one that still matches what
 * its source would make. A slug the server numbered (`hello-2`) differs from that, so it is left alone.
 */
function seedFollowing(entity: EntityDef | undefined, values: Record<string, unknown>, published: boolean): Set<string> {
  const following = new Set<string>()
  for (const [name, field] of Object.entries(entity?.fields ?? {})) {
    if (field.type !== "slug" || !followsSource(values, field, published, false)) continue
    const stored = values[name]
    const source = field.from === undefined ? undefined : values[field.from]
    const derived = typeof source === "string" ? slugify(source) : ""
    if (stored === undefined || stored === null || stored === "" || stored === derived) following.add(name)
  }
  return following
}

function entityIn(schema: SchemaDef | undefined, kind: "collection" | "singleton", name: string): EntityDef | undefined {
  if (!schema) return undefined
  return kind === "singleton" ? schema.singletons?.[name] : schema.collections[name]
}

const message = (failure: unknown) => (failure instanceof Error ? failure.message : "Something went wrong")

/**
 * Binds one entry to autosave and the API. It loads the entry once; later changes to `target` are ignored, so a
 * new entry keeps its editor (and its pending changes) when the address becomes its id. Key the component on the
 * entry to open another.
 */
export function useEntryEditor(target: EditorTarget, options: { onCreated?(id: string): void } = {}): EntryEditor {
  const queryClient = useQueryClient()
  const schema = useSchema()
  const [initial] = useState(target)
  const kind = initial.kind === "singleton" ? "singleton" : "collection"
  const name = initial.kind === "new" ? initial.collection : initial.name
  const entity = entityIn(schema, kind, name)

  const [phase, setPhase] = useState<Phase>("loading")
  const [loadError, setLoadError] = useState<string | null>(null)
  const [entry, setEntry] = useState<Entry | null>(null)
  const [values, setValues] = useState<Record<string, unknown>>({})
  const [formKey, setFormKey] = useState(0)
  const [state, setState] = useState<AutosaveState>({ kind: "saved", version: 0 })
  const [banner, setBannerState] = useState<Banner | null>(null)
  const [issues, setIssues] = useState<Record<string, string[]>>({})
  const [sessionEnded, setSessionEnded] = useState(false)
  const [busy, setBusy] = useState<Busy>(null)
  const [actionError, setActionError] = useState<string | null>(null)
  const [following, setFollowingState] = useState<ReadonlySet<string>>(new Set())
  const [blockDropped, setBlockDropped] = useState<string[]>([])

  // What the callbacks below need, read when they run rather than when they were made.
  const r = useRef({
    autosave: null as Autosave | null,
    id: initial.kind === "collection" ? initial.id : (undefined as string | undefined),
    values: {} as Record<string, unknown>,
    /** How many times each field has changed, to tell a newer local change from what a save sent. */
    seq: new Map<string, number>(),
    /** Fields changed since the last successful save: what an overwrite may send. */
    edited: new Set<string>(),
    following: new Set<string>(),
    banner: null as Banner | null,
    lastEntry: undefined as Entry | undefined,
    /** Set while an overwrite is out: the change counts when it started, so changes made since are kept. */
    overwriteFrom: null as Map<string, number> | null,
    refreshedFor: null as ApiFailure | null,
    /** Block fields left out of saves because their block type no longer has them, as "Hero: Subtitle". */
    blockDropped: [] as string[],
    /** Whether the screen has been told the id `create` made. */
    announced: false,
    unloading: false,
    leaving: false,
    onCreated: options.onCreated,
  }).current
  r.onCreated = options.onCreated

  const knownFields = (): ReadonlySet<string> => {
    const fresh = entityIn(queryClient.getQueryData(schemaQuery.queryKey), kind, name)
    return new Set(Object.keys(fresh?.fields ?? {}))
  }
  /**
   * A blocks field's value without the fields each block's type no longer has, by the schema as last read, so the
   * server does not refuse the whole list. What was left out is named in the dropped notice.
   */
  const withoutRemovedFields = (field: string, value: unknown): unknown => {
    const schemaNow = queryClient.getQueryData(schemaQuery.queryKey)
    const def = entityIn(schemaNow, kind, name)?.fields[field]
    if (def?.type !== "blocks") return value
    const stripped = stripRemovedFields(value, def.allow, schemaNow?.blocks ?? {})
    const words = stripped.dropped.map((one) => `${labelOf(one.type, schemaNow?.blocks?.[one.type])}: ${labelOf(one.field)}`).filter((one) => !r.blockDropped.includes(one))
    if (words.length > 0) {
      r.blockDropped = [...r.blockDropped, ...words]
      setBlockDropped(r.blockDropped)
    }
    return stripped.value
  }
  const targetNow = (): Target => (kind === "singleton" ? { kind, name } : { kind, name, id: r.id ?? "" })
  const setBanner = (next: Banner | null) => {
    r.banner = next
    setBannerState(next)
  }
  const setLocal = (next: Record<string, unknown>) => {
    r.values = next
    setValues(next)
  }

  /** Starts over from what the server has: values, inputs, following slugs and a new autosave. */
  function start(loaded: Entry | null) {
    r.autosave?.dispose()
    r.autosave = null
    const next = valuesOf(loaded)
    setLocal(next)
    setEntry(loaded)
    r.lastEntry = undefined
    r.seq.clear()
    r.edited.clear()
    r.overwriteFrom = null
    r.following = seedFollowing(entityIn(queryClient.getQueryData(schemaQuery.queryKey), kind, name), next, loaded?.publishedVersion != null)
    setFollowingState(new Set(r.following))
    setBanner(null)
    setIssues({})
    setActionError(null)
    r.blockDropped = []
    setBlockDropped([])
    setFormKey((key) => key + 1)
    // Made here, not in an effect, so it exists before any input can send a change.
    startAutosave(loaded?.version ?? 0)
    setPhase("ready")
  }

  async function fetchEntry(): Promise<Entry | null> {
    if (kind === "singleton") return getSingleton(name)
    return r.id === undefined ? null : getEntry(name, r.id)
  }

  // Load once. The inputs are not shown until this is done, so none of them sees the loaded values as a change.
  useEffect(() => {
    let live = true
    if (initial.kind === "new") start(null)
    else
      fetchEntry().then(
        (loaded) => {
          if (!live) return
          if (loaded === null && kind === "collection") setPhase("missing")
          else start(loaded)
        },
        (failure: unknown) => {
          if (!live) return
          setLoadError(message(failure))
          setPhase("error")
        },
      )
    return () => {
      live = false
      r.autosave?.dispose()
      r.autosave = null
    }
    // Loads only when the editor opens; see the comment on the hook.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  /**
   * After a save: takes the server's value for each field it changed (a numbered slug, a filled-in slug), unless the
   * person has changed that field since the save was sent. Their newer typing always wins.
   */
  function applyServer(saved: Entry, sentAt: Map<string, number>) {
    let next = r.values
    for (const field of knownFields()) {
      if (!(field in saved) || (r.seq.get(field) ?? 0) !== (sentAt.get(field) ?? 0)) continue
      if (!same(saved[field], next[field])) next = { ...next, [field]: saved[field] }
    }
    if (next !== r.values) setLocal(next)
  }

  /** After an overwrite: shows what the server kept, except fields changed since the overwrite started. */
  function showResult(saved: Entry, from: Map<string, number>) {
    const next = valuesOf(saved)
    for (const [field, count] of r.seq) if (count !== (from.get(field) ?? 0)) next[field] = r.values[field]
    setLocal(next)
    setFormKey((key) => key + 1)
  }

  async function refreshThenRetry(autosave: Autosave, failure: ApiFailure) {
    await refreshSchema(queryClient)
    if (r.autosave !== autosave) return
    // A field inside a block (`body.2.subtitle`) its block type no longer has: send the list again without it.
    let resent = false
    for (const field of new Set(failure.issues.map((issue) => fieldOf(issue.path)))) {
      const before = r.values[field]
      const after = withoutRemovedFields(field, before)
      if (after === before) continue
      change(field, after, false)
      resent = true
    }
    if (resent) {
      void autosave.flush()
      return
    }
    const known = knownFields()
    // Only when the fresh schema really lacks a field, so a server that keeps refusing does not start a loop.
    if (failure.issues.some((issue) => !known.has(fieldOf(issue.path)))) autosave.retry()
  }

  function onState(autosave: Autosave, next: AutosaveState) {
    if (r.autosave !== autosave) return
    setState(next)
    if (next.id !== undefined && !r.announced) {
      r.announced = true
      r.id = next.id
      r.onCreated?.(next.id)
    }
    if (next.entry && next.entry !== r.lastEntry) {
      r.lastEntry = next.entry
      setEntry(next.entry)
    }
    if (next.kind === "stale") setBanner({ by: next.staleBy ?? null, version: Number(next.error?.extra.version ?? next.version), from: "save" })
    else if (r.banner?.from === "save") setBanner(null)
    if (next.kind === "saved" && r.overwriteFrom && next.entry) {
      const from = r.overwriteFrom
      r.overwriteFrom = null
      showResult(next.entry, from)
    } else if (stopped(next.kind)) r.overwriteFrom = null // The overwrite did not go through; nothing to show
    const error = next.error
    if (next.kind === "failed" && error?.code === "invalid" && error !== r.refreshedFor && error.issues.some((issue) => UNKNOWN_FIELD.test(issue.message))) {
      r.refreshedFor = error
      void refreshThenRetry(autosave, error)
    }
  }

  /** After a successful save, the fields not changed since it was sent are saved. */
  function markSaved(sentAt: Map<string, number>) {
    for (const field of [...r.edited]) if ((r.seq.get(field) ?? 0) === (sentAt.get(field) ?? 0)) r.edited.delete(field)
  }

  /** One autosave per loaded version. A new entry keeps its autosave when it gets an id. */
  function startAutosave(version: number) {
    const keep = () => ({ keepalive: r.unloading })
    const autosave: Autosave = createAutosave({
      version,
      create:
        kind === "collection" && r.id === undefined
          ? async (body) => {
              const sentAt = new Map(r.seq)
              const made = await createEntry(name, body, keep())
              if (r.autosave === autosave) {
                r.id = made.id
                markSaved(sentAt)
                applyServer(made, sentAt)
              }
              return { id: made.id, version: made.version, entry: made }
            }
          : undefined,
      save: async (changes, saveVersion) => {
        const sentAt = new Map(r.seq)
        const saved = await saveEntry(targetNow(), changes, saveVersion, keep())
        if (r.autosave === autosave) {
          markSaved(sentAt)
          applyServer(saved, sentAt)
        }
        return { version: saved.version, entry: saved }
      },
      isFollowingSlug: (field) => r.following.has(field),
      knownFields,
    })
    r.autosave = autosave
    setState(autosave.state)
    autosave.subscribe((next) => onState(autosave, next))
  }

  // Closing the tab sends what is waiting. The browser asks first when saving has already failed, when a
  // file is still being uploaded, or when what is waiting is too big to be sent after the page closes.
  useEffect(() => {
    /** Roughly how big the next save is: every field changed since the last successful save. */
    const waitingBytes = () =>
      new Blob([JSON.stringify(Object.fromEntries([...r.edited].map((field) => [field, r.values[field] ?? null])))]).size
    /** Starts sending what is waiting. Returns false when it may not arrive if the page closes now. */
    const send = (): boolean => {
      const autosave = r.autosave
      if (!autosave || autosave.state.kind === "saved" || stopped(autosave.state.kind)) return true
      const fits = waitingBytes() <= KEEPALIVE_LIMIT
      r.unloading = fits
      void autosave.flush().finally(() => {
        r.unloading = false
      })
      return fits
    }
    const beforeUnload = (event: BeforeUnloadEvent) => {
      const autosave = r.autosave
      if (!autosave || r.leaving) return
      if (stopped(autosave.state.kind) || !send() || pendingUploads() > 0) {
        event.preventDefault()
        event.returnValue = ""
      }
    }
    window.addEventListener("beforeunload", beforeUnload)
    const pageHide = () => void send()
    window.addEventListener("pagehide", pageHide)
    return () => {
      window.removeEventListener("beforeunload", beforeUnload)
      window.removeEventListener("pagehide", pageHide)
    }
  }, [r])

  // While this editor has changes to save, or a file on its way, it asks the person to log in again here instead of leaving for /login.
  useEffect(
    () =>
      claimUnauthorized(() => {
        const autosave = r.autosave
        if (!autosave || r.leaving || (autosave.state.kind === "saved" && pendingUploads() === 0)) return false
        setSessionEnded(true)
        return true
      }),
    [r],
  )

  // Blocks are named by the values when the save failed, not as they move afterwards: that is the list the server read.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const shownIssues = useMemo(() => withSaveIssues(issues, state, entity, values, schema), [issues, state, entity, schema])

  /** A change from an input. `strip` is false when the value was just stripped of removed block fields. */
  function change(field: string, input: unknown, strip = true) {
    const value = strip ? withoutRemovedFields(field, input) : input
    setLocal({ ...r.values, [field]: value })
    r.seq.set(field, (r.seq.get(field) ?? 0) + 1)
    r.edited.add(field)
    setIssues((previous) => {
      if (!(field in previous)) return previous
      const next = { ...previous }
      delete next[field]
      return next
    })
    r.autosave?.change(field, value)
  }

  function setFollowing(field: string, on: boolean) {
    if (on) r.following.add(field)
    else r.following.delete(field)
    setFollowingState(new Set(r.following))
  }

  async function publish() {
    const autosave = r.autosave
    if (!autosave) return
    setBusy("publish")
    setActionError(null)
    try {
      await autosave.flush()
      const saved = autosave.state
      // Nothing is published that was not saved first.
      if (saved.kind !== "saved" || r.autosave !== autosave) return
      if (kind === "collection" && r.id === undefined) return
      const published = await publishEntry(targetNow(), saved.version)
      // Publishing records the publisher on the draft. The published entry it returns may not name them, so use who is logged in.
      const me = queryClient.getQueryData(authQuery.queryKey)?.user?.name
      const updatedBy = published.updatedBy ?? (me === undefined ? undefined : { kind: "user", name: me })
      setEntry((current) =>
        current
          ? {
              ...current,
              publishedVersion: published.version,
              publishedAt: published.publishedAt,
              ...(updatedBy ? { updatedBy } : {}),
              ...(published.updatedAt ? { updatedAt: published.updatedAt } : {}),
            }
          : current,
      )
      setIssues({})
    } catch (failure) {
      if (failure instanceof ApiFailure && failure.code === "stale") {
        const version = typeof failure.extra.version === "number" ? failure.extra.version : autosave.state.version
        setBanner({ by: (failure.extra.updatedBy as UpdatedBy | null | undefined) ?? null, version, from: "publish" })
      } else if (failure instanceof ApiFailure && failure.code === "invalid" && failure.issues.length > 0) {
        const schemaNow = queryClient.getQueryData(schemaQuery.queryKey)
        setIssues(issuesByField(failure.issues, entityIn(schemaNow, kind, name), r.values, schemaNow))
      } else setActionError(message(failure))
    } finally {
      setBusy(null)
    }
  }

  async function unpublish() {
    setBusy("unpublish")
    setActionError(null)
    try {
      const draft = await unpublishEntry(targetNow())
      setEntry((current) => (current ? { ...current, ...metaOf(draft), publishedVersion: null, publishedAt: null } : current))
    } catch (failure) {
      setActionError(message(failure))
    } finally {
      setBusy(null)
    }
  }

  async function remove() {
    if (kind !== "collection" || r.id === undefined) return false
    setBusy("delete")
    setActionError(null)
    try {
      await deleteEntry(name, r.id)
      r.leaving = true
      r.autosave?.dispose()
      r.autosave = null
      await queryClient.invalidateQueries({ queryKey: ["list", name] })
      return true
    } catch (failure) {
      setActionError(message(failure))
      setBusy(null)
      return false
    }
  }

  /** Starts over from the entry as the server has it now. */
  async function loadAgain() {
    const loaded = await fetchEntry()
    if (loaded === null && kind === "collection") setPhase("missing")
    else start(loaded)
  }

  async function reload() {
    setBusy("reload")
    setActionError(null)
    try {
      await loadAgain()
    } catch (failure) {
      setActionError(message(failure))
    } finally {
      setBusy(null)
    }
  }

  async function refreshPublished() {
    if (r.leaving || (kind === "collection" && r.id === undefined)) return
    const loaded = await fetchEntry().catch(() => null) // the next save or reload says it too
    if (loaded) setEntry((current) => (current ? { ...current, publishedVersion: loaded.publishedVersion, publishedAt: loaded.publishedAt } : current))
  }

  /** After a save found a newer version. A publish that found one offers only Reload, so nothing is published unseen. */
  async function overwrite() {
    const autosave = r.autosave
    if (!autosave || autosave.state.kind !== "stale") return
    r.overwriteFrom = new Map(r.seq)
    autosave.overwrite()
  }

  function loggedIn(user: User) {
    queryClient.setQueryData(authQuery.queryKey, { needsSetup: false, user })
    setSessionEnded(false)
    r.autosave?.retry()
  }

  return {
    phase,
    loadError,
    entity,
    entry,
    values,
    formKey,
    state,
    dropped: [...(state.dropped ?? []).map((field) => labelOf(field)), ...blockDropped],
    banner,
    issues: shownIssues,
    publishIssues: issues,
    sessionEnded,
    busy,
    actionError,
    following,
    setFollowing,
    change: (field, value) => change(field, value),
    publish,
    unpublish,
    remove,
    reload,
    refreshPublished,
    overwrite,
    retry: () => r.autosave?.retry(),
    loggedIn,
    flush: () => r.autosave?.flush() ?? Promise.resolve(),
    stuck: () => {
      const autosave = r.autosave
      return !r.leaving && autosave !== null && stopped(autosave.state.kind)
    },
    leaving: () => r.leaving,
    id: () => r.id,
  }
}
