import type { UpdatedBy } from "@powcket/schema"
import { isStorableText, normalizeDate, type Issue, type ParsedEntity, type ParsedSchema } from "@powcket/schema/validate"
import type { Kysely } from "kysely"
import { can } from "../auth/permissions.ts"
import { TOKENS, USERS } from "../auth/tables.ts"
import { actorValue, namesOf, type Actor } from "../content/actors.ts"
import { SINGLETON_ID, type Batch, type BatchItem, type Store } from "../content/store.ts"
import type { Db } from "../db/open.ts"
import { ApiError } from "../errors.ts"
import { RELEASE_ITEMS, RELEASES } from "./tables.ts"

const MINUTE = 60 * 1000
const MAX_NAME = 80
/** How long after its time a scheduled release may go out before it counts as late. */
const LATE = 5 * MINUTE

export type ReleaseStatus = "open" | "scheduled" | "publishing" | "published" | "failed"
export type ReleaseAction = "publish" | "unpublish"
export type ReleaseNote = "changed" | "needs_value" | "nothing_to_publish" | "gone"
/** Why a release couldn't go out. `type` is null when it isn't about one entry. */
export type ReleaseProblem = { type: string | null; entryId: string | null; title: string | null; message: string; path?: string }
export type ReleaseItem = {
  /** The collection or singleton. Null when it is gone from the schema. */
  type: string | null
  /** Null for a singleton. */
  entryId: string | null
  title: string | null
  action: ReleaseAction
  addedAt: string
  addedBy: UpdatedBy | null
  notes: ReleaseNote[]
  /** What stops it from being published. */
  issues: Issue[]
  /** On a published release: the version of the draft when it went out. Null if the entry was gone by then. */
  publishedVersion: number | null
}
export type ReleaseSummary = {
  id: string
  name: string
  status: ReleaseStatus
  /** How many entries it has. */
  items: number
  /** When it is scheduled. On a published release, only if it went out on schedule. */
  publishAt: string | null
  publishedAt: string | null
  /** It went out well after its time, because no server was running or it ran into an error. */
  late: boolean
  scheduledBy: UpdatedBy | null
  /** Who published it by hand. */
  publishedBy: UpdatedBy | null
  createdAt: string
  problems: ReleaseProblem[]
}
export type Release = ReleaseSummary & { list: ReleaseItem[] }
/** Says which release an entry is in. */
export type ReleaseRef = {
  entryId: string | null
  action: ReleaseAction
  release: { id: string; name: string; status: ReleaseStatus; publishAt: string | null }
}

/** Input is checked here, so it can come straight from a request. */
export interface Releases {
  /** Those that can still go out first, by schedule and then by name. Then published ones, newest first. */
  list(): Promise<ReleaseSummary[]>
  get(id: string): Promise<Release>
  create(input: unknown, by: Actor): Promise<Release>
  rename(id: string, input: unknown): Promise<Release>
  /** Deletes a release that isn't published. Its entries stay as they are. */
  remove(id: string): Promise<void>
  /** Adds an entry, or moves it from the release it is in. */
  addItem(id: string, input: unknown, by: Actor): Promise<Release>
  /** `entryId` is left out for a singleton. */
  removeItem(id: string, type: string, entryId?: string): Promise<Release>
  /** Every entry of a type that is in a release that isn't published. */
  entries(type: string): Promise<ReleaseRef[]>
  /** Takes an entry out of its release. For `leaveRelease` of `createStore`. */
  leave(trx: Kysely<any>, entity: ParsedEntity, id: string): Promise<void>
  /**
   * Publishes the latest draft of every entry, or nothing. The answer is the release as it ends up, `published` or
   * `failed`. The scheduler gives its `claimId`, and nothing happens if another server has taken over. Without one, a
   * release that is published or being published is a `conflict`.
   */
  publish(id: string, by: Actor | null, options?: { claimId?: string; now?: Date }): Promise<Release>
  /** `input` is `{ at }`, a time in the future with its offset. */
  schedule(id: string, input: unknown, by: Actor, now?: Date): Promise<Release>
  unschedule(id: string): Promise<Release>
}

/** Ends the transaction of a release that can't go out. */
class Refused extends Error {
  readonly problems: ReleaseProblem[]
  constructor(problems: ReleaseProblem[]) {
    super("The release can't be published")
    this.problems = problems
  }
}

/** `store` publishes the entries, so it has to serve the same schema. */
export function createReleases(db: Db, schema: ParsedSchema, store: Store): Releases {
  const { kysely } = db
  const entitiesById = new Map([...schema.entities.values()].map((entity) => [entity.id, entity]))

  /** Reads a release and keeps it as it is until the transaction ends. */
  async function lock(trx: Kysely<any>, id: string): Promise<any> {
    let query = trx.selectFrom(RELEASES).selectAll().where("id", "=", id)
    // SQLite already allows only one writer at a time.
    if (db.kind === "postgres") query = query.forUpdate()
    const row = await query.executeTakeFirst()
    if (!row) throw noRelease()
    return row
  }

  async function lockToChange(trx: Kysely<any>, id: string): Promise<any> {
    const row = await lock(trx, id)
    if (row.status === "published") throw isPublished()
    if (row.status === "publishing") throw isPublishing()
    return row
  }

  /** The entry a request is about. A singleton has no id there. */
  function entryNamed(type: unknown, id: unknown): { entity: ParsedEntity; entryId: string } {
    const entity = typeof type === "string" ? schema.entities.get(type) : undefined
    if (!entity) throw invalid("type", "must be the name of a collection or singleton")
    if (entity.kind === "singleton") {
      if (id !== undefined) throw invalid("id", "must be left out for a singleton")
      return { entity, entryId: SINGLETON_ID }
    }
    if (!isStorableText(id)) throw invalid("id", "must be the id of an entry")
    return { entity, entryId: id }
  }

  const summaryOf = (row: any, names: Map<string, UpdatedBy>, items: number): ReleaseSummary => ({
    id: row.id,
    name: row.name,
    status: row.status,
    items,
    publishAt: row.publishAt,
    publishedAt: row.publishedAt,
    late: row.publishedAt !== null && row.publishAt !== null && Date.parse(row.publishedAt) - Date.parse(row.publishAt) > LATE,
    scheduledBy: names.get(row.scheduledBy) ?? null,
    publishedBy: names.get(row.publishedBy) ?? null,
    createdAt: row.createdAt,
    problems: row.problems === null ? [] : JSON.parse(row.problems),
  })

  async function itemOf(batch: Batch, row: any, names: Map<string, UpdatedBy>, isDone: boolean): Promise<ReleaseItem> {
    const entity = entitiesById.get(row.entityId)
    const item: ReleaseItem = {
      type: entity?.name ?? null,
      entryId: row.entryId === SINGLETON_ID ? null : row.entryId,
      title: row.title,
      action: row.action,
      addedAt: row.addedAt,
      addedBy: names.get(row.addedBy) ?? null,
      notes: [],
      issues: [],
      publishedVersion: row.publishedVersion === null ? null : Number(row.publishedVersion),
    }
    if (isDone) return { ...item, notes: item.publishedVersion === null ? ["gone"] : [] }
    const check = entity ? await batch.check({ entity, id: row.entryId, action: row.action }) : { gone: true as const }
    if (check.gone) return { ...item, notes: ["gone"] }
    if (check.version !== Number(row.addedVersion)) item.notes.push("changed")
    if (check.issues.length > 0) item.notes.push("needs_value")
    if (check.unchanged) item.notes.push("nothing_to_publish")
    return { ...item, title: check.title, issues: check.issues }
  }

  const itemsOf = (trx: Kysely<any>, id: string) =>
    trx.selectFrom(RELEASE_ITEMS).selectAll().where("releaseId", "=", id).orderBy("addedAt").orderBy("entityId").orderBy("entryId")

  const get = (id: string): Promise<Release> =>
    store.batch(async (batch, trx) => {
      const row = await trx.selectFrom(RELEASES).selectAll().where("id", "=", id).executeTakeFirst()
      if (!row) throw noRelease()
      const items = await itemsOf(trx, id).execute()
      const names = await namesOf(trx, [row.scheduledBy, row.publishedBy, ...items.map((item) => item.addedBy)])
      const list: ReleaseItem[] = []
      for (const item of items) list.push(await itemOf(batch, item, names, row.status === "published"))
      return { ...summaryOf(row, names, items.length), list }
    })

  /** Reads a name and checks that no other release that isn't published has it. */
  async function freeName(trx: Kysely<any>, input: unknown, own?: string): Promise<string> {
    const { name: given } = objectOf(input, ["name"])
    const name = isStorableText(given) ? given.trim() : ""
    if (name.length < 1 || name.length > MAX_NAME) throw invalid("name", `must be 1 to ${MAX_NAME} characters`)
    const taken = await trx.selectFrom(RELEASES).select("id").where("name", "=", name).where("active", "=", 1).executeTakeFirst()
    if (taken && taken.id !== own) throw nameTaken()
    return name
  }

  return {
    async list() {
      const rows = await kysely
        .selectFrom(RELEASES)
        .selectAll(RELEASES)
        .select((eb) =>
          eb.selectFrom(RELEASE_ITEMS).select((item) => item.fn.countAll().as("count")).whereRef(`${RELEASE_ITEMS}.releaseId`, "=", `${RELEASES}.id`).as("items"),
        )
        .execute()
      const names = await namesOf(kysely, rows.flatMap((row) => [row.scheduledBy, row.publishedBy]))
      const releases = rows.map((row) => summaryOf(row, names, Number(row.items))) // Postgres returns large numbers as text
      const coming = releases.filter(({ status }) => status !== "published")
      const published = releases.filter(({ status }) => status === "published")
      // "~" comes after every date.
      coming.sort((a, b) => compare(a.publishAt ?? "~", b.publishAt ?? "~") || a.name.localeCompare(b.name))
      published.sort((a, b) => compare(b.publishedAt!, a.publishedAt!))
      return [...coming, ...published]
    },

    get,

    async create(input, by) {
      const id = crypto.randomUUID()
      await kysely.transaction().execute(async (trx) => {
        const name = await freeName(trx, input)
        const values = { id, name, status: "open", active: 1, createdAt: new Date().toISOString(), createdBy: actorValue(by) }
        await trx.insertInto(RELEASES).values(values).execute()
      }).catch((error) => {
        throw isDuplicate(error) ? nameTaken() : error
      })
      return get(id)
    },

    async rename(id, input) {
      await kysely.transaction().execute(async (trx) => {
        await lockToChange(trx, id)
        await trx.updateTable(RELEASES).set({ name: await freeName(trx, input, id) }).where("id", "=", id).execute()
      }).catch((error) => {
        throw isDuplicate(error) ? nameTaken() : error
      })
      return get(id)
    },

    async remove(id) {
      await kysely.transaction().execute(async (trx) => {
        await lockToChange(trx, id)
        await trx.deleteFrom(RELEASE_ITEMS).where("releaseId", "=", id).execute()
        await trx.deleteFrom(RELEASES).where("id", "=", id).execute()
      })
    },

    async addItem(id, input, by) {
      const { type, id: given, action } = objectOf(input, ["type", "id", "action"])
      const { entity, entryId } = entryNamed(type, given)
      if (action !== "publish" && action !== "unpublish") throw invalid("action", 'must be "publish" or "unpublish"')
      await store.batch(async (batch, trx) => {
        await lockToChange(trx, id)
        const check = await batch.check({ entity, id: entryId, action })
        if (check.gone) throw new ApiError("not_found", `There is no entry "${entryId}" in "${entity.name}"`)
        if (action === "unpublish" && !check.live) throw invalid("action", "can't be unpublish, because this entry isn't live")
        await leave(trx, entity, entryId)
        await trx
          .insertInto(RELEASE_ITEMS)
          .values({
            releaseId: id,
            entityId: entity.id,
            entryId,
            action,
            title: check.title,
            addedVersion: check.version,
            addedAt: new Date().toISOString(),
            addedBy: actorValue(by),
            active: 1,
          })
          .execute()
      }).catch((error) => {
        throw isDuplicate(error) ? new ApiError("conflict", "Someone else just added this entry to a release") : error
      })
      return get(id)
    },

    async removeItem(id, type, given) {
      const { entity, entryId } = entryNamed(type, given)
      await kysely.transaction().execute(async (trx) => {
        await lockToChange(trx, id)
        const { numDeletedRows } = await trx
          .deleteFrom(RELEASE_ITEMS)
          .where("releaseId", "=", id)
          .where("entityId", "=", entity.id)
          .where("entryId", "=", entryId)
          .executeTakeFirst()
        if (numDeletedRows === 0n) throw new ApiError("not_found", "This entry isn't in the release")
      })
      return get(id)
    },

    async entries(type) {
      const entity = schema.entities.get(type)
      if (!entity) throw new ApiError("not_found", `There is no collection or singleton named "${type}"`)
      const rows = await kysely
        .selectFrom(`${RELEASE_ITEMS} as item`)
        .innerJoin(`${RELEASES} as release`, "release.id", "item.releaseId")
        .select(["item.entryId", "item.action", "release.id", "release.name", "release.status", "release.publishAt"])
        .where("item.entityId", "=", entity.id)
        .where("item.active", "=", 1)
        .orderBy("item.entryId")
        .execute()
      return rows.map(({ entryId, action, ...release }) => ({
        entryId: entity.kind === "singleton" ? null : entryId,
        action,
        release,
      })) as ReleaseRef[]
    },

    leave,

    async publish(id, by, { claimId, now = new Date() } = {}) {
      const time = now.toISOString()
      /** False if another server took over from the one with this claim. */
      const isOurs = (row: any): boolean => {
        if (claimId !== undefined) return row.status === "publishing" && row.claimId === claimId
        if (row.status === "published") throw isPublished()
        if (row.status === "publishing" && row.claimedUntil > time) throw isPublishing()
        return true
      }
      // Publishing by hand replaces the schedule, so only a release that went out on schedule still has its time.
      const ended = { claimId: null, claimedUntil: null, ...(claimId === undefined && { publishAt: null, scheduledBy: null }) }
      const titles = new Map<string, string | null>()
      const keyOf = (type: string, entryId: string) => `${type}/${entryId}`
      const problemOf = (type: string, entryId: string, { path, message }: Issue): ReleaseProblem => ({
        type,
        entryId: schema.entities.get(type)!.kind === "singleton" ? null : entryId,
        title: titles.get(keyOf(type, entryId)) ?? null,
        message,
        path,
      })

      let problems: ReleaseProblem[]
      try {
        await store.batch(async (batch, trx) => {
          const row = await lock(trx, id)
          if (!isOurs(row)) return
          // Removing someone, or deleting a token, doesn't remove what they scheduled. It just doesn't go out.
          if (claimId !== undefined && !(await canStillPublish(trx, row.scheduledBy)))
            throw new Refused([{ type: null, entryId: null, title: null, message: "Whoever scheduled this release can't publish any more, so it wasn't published. Check it, then schedule it again." }])
          // Locked before the entries, as `leaveRelease` does, so an entry published on its own waits or has left already.
          const items = await (db.kind === "postgres" ? itemsOf(trx, id).forUpdate() : itemsOf(trx, id)).execute()
          if (items.length === 0) {
            if (claimId === undefined) throw noEntries()
            throw new Refused([{ type: null, entryId: null, title: null, message: "The release has no entries" }])
          }

          const ready: (BatchItem & { version: number })[] = []
          const found: ReleaseProblem[] = []
          for (const { entityId, entryId, action } of items) {
            const entity = entitiesById.get(entityId)
            if (!entity) continue
            const check = await batch.check({ entity, id: entryId, action }, { lock: true })
            if (check.gone) continue
            titles.set(keyOf(entity.name, entryId), check.title)
            found.push(...check.issues.map((issue) => problemOf(entity.name, entryId, issue)))
            ready.push({ entity, id: entryId, action, version: check.version })
          }
          if (found.length > 0) throw new Refused(found)

          await batch.apply(ready, by ?? actorOf(row.scheduledBy))
          await trx.updateTable(RELEASE_ITEMS).set({ active: null }).where("releaseId", "=", id).execute()
          for (const { entity, id: entryId, version } of ready)
            await trx
              .updateTable(RELEASE_ITEMS)
              .set({ publishedVersion: version, title: titles.get(keyOf(entity.name, entryId)) })
              .where("releaseId", "=", id)
              .where("entityId", "=", entity.id)
              .where("entryId", "=", entryId)
              .execute()
          await trx
            .updateTable(RELEASES)
            .set({ ...ended, status: "published", active: null, problems: null, publishedAt: time, publishedBy: actorValue(by) })
            .where("id", "=", id)
            .execute()
        })
        return get(id)
      } catch (error) {
        const { type, id: entryId } = error instanceof ApiError && error.code === "conflict" ? (error.extra as { type?: string; id?: string }) : {}
        if (error instanceof Refused) problems = error.problems
        else if (type !== undefined && entryId !== undefined) problems = (error as ApiError).issues.map((issue) => problemOf(type, entryId, issue))
        else throw error
      }
      await kysely.transaction().execute(async (trx) => {
        if (!isOurs(await lock(trx, id))) return
        await trx.updateTable(RELEASES).set({ ...ended, status: "failed", problems: JSON.stringify(problems) }).where("id", "=", id).execute()
      })
      return get(id)
    },

    async schedule(id, input, by, now = new Date()) {
      const { at } = objectOf(input, ["at"])
      // Without an offset it isn't clear which moment is meant.
      const publishAt = typeof at === "string" && at.includes("T") ? normalizeDate(at) : undefined
      if (publishAt === undefined) throw invalid("at", 'must be a time with its offset, such as "2030-01-31T09:00:00+08:00"')
      if (publishAt <= now.toISOString()) throw invalid("at", "must be in the future")
      await kysely.transaction().execute(async (trx) => {
        await lockToChange(trx, id)
        if (!(await itemsOf(trx, id).limit(1).executeTakeFirst())) throw noEntries()
        const values = { status: "scheduled", publishAt, scheduledBy: actorValue(by), problems: null }
        await trx.updateTable(RELEASES).set(values).where("id", "=", id).execute()
      })
      return get(id)
    },

    async unschedule(id) {
      await kysely.transaction().execute(async (trx) => {
        const { status } = await lockToChange(trx, id)
        if (status !== "scheduled") throw new ApiError("conflict", "This release isn't scheduled")
        await trx.updateTable(RELEASES).set({ status: "open", publishAt: null, scheduledBy: null }).where("id", "=", id).execute()
      })
      return get(id)
    },
  }
}

/** Whether the user or token in `scheduledBy` is still there, and can still publish. */
async function canStillPublish(trx: Kysely<any>, value: string | null): Promise<boolean> {
  const actor = actorOf(value)
  if (actor?.kind === "user") {
    const user = await trx.selectFrom(USERS).select("role").where("id", "=", actor.id).executeTakeFirst()
    return user !== undefined && can({ kind: "user", id: actor.id, role: user.role }, "write")
  }
  if (actor?.kind === "token") {
    const token = await trx.selectFrom(TOKENS).select("scope").where("id", "=", actor.id).executeTakeFirst()
    return token !== undefined && can({ kind: "token", id: actor.id, scope: token.scope }, "write")
  }
  return false
}

/** The reverse of `actorValue`. */
function actorOf(value: string | null): Actor | null {
  const [kind, id] = value?.split(":") ?? []
  return (kind === "user" || kind === "token") && id ? { kind, id } : null
}

async function leave(trx: Kysely<any>, entity: ParsedEntity, id: string): Promise<void> {
  await trx.deleteFrom(RELEASE_ITEMS).where("entityId", "=", entity.id).where("entryId", "=", id).where("active", "=", 1).execute()
}

const compare = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0)
const isPublished = () => new ApiError("conflict", "This release is already published")
const isPublishing = () => new ApiError("conflict", "This release is being published right now")
const noEntries = () => new ApiError("invalid", "Add an entry to this release first")
const noRelease = () => new ApiError("not_found", "There is no release with this id")
const invalid = (path: string, message: string) => new ApiError("invalid", `"${path}" ${message}`, [{ path, message }])
const nameTaken = () => invalid("name", "is already used by another release")

function objectOf(input: unknown, names: string[]): Record<string, unknown> {
  if (typeof input !== "object" || input === null || Array.isArray(input)) throw invalid("input", "must be an object")
  const unknown = Object.keys(input).find((name) => !names.includes(name))
  if (unknown !== undefined) throw invalid(unknown, "is not a known setting")
  return input as Record<string, unknown>
}

/** Someone else wrote the same name or entry at the same moment. */
function isDuplicate(error: unknown): boolean {
  const { code, errcode } = error as { code?: string; errcode?: number }
  return code === "23505" || errcode === 2067
}
