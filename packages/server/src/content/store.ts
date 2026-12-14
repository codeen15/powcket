import type { EntryEvent, Stage } from "@powcket/schema"
import {
  missingRequired,
  slugify,
  validateEntry,
  type Issue,
  type ParsedEntity,
  type ParsedSchema,
} from "@powcket/schema/validate"
import { sql, type Kysely, type SelectQueryBuilder } from "kysely"
import type { Db } from "../db/open.ts"
import { isManyRelation, joinTable, uniqueIndex } from "../db/tables.ts"
import { ApiError } from "../errors.ts"
import type { Recorder } from "../webhooks/events.ts"
import { actorValue, namesOf, type Actor } from "./actors.ts"
import { fromRow, toColumns, toData, type EntryJson } from "./codec.ts"
import { applyIncludes } from "./include.ts"
import { findMissingTargets, knownTargets, loadLinks, saveLinks } from "./links.ts"
import { parseQuery, type Query, type Status } from "./query.ts"
import { entryTitle } from "./title.ts"
import { publishedVersionSql, whereSql } from "./where.ts"

/** The id of a singleton's only entry. */
export const SINGLETON_ID = "singleton"

const SLUG_ATTEMPTS = 10

export type { Actor }
/** `by` is who makes the change. `version` is the draft version the change is based on, and is refused if it isn't the latest. */
export type WriteOptions = { by?: Actor | null; version?: number }

/** `filesBase` goes in front of the addresses of included files, such as "https://cms.example.com". */
export type ReadOptions = { filesBase?: string }

export type BatchItem = { entity: ParsedEntity; id: string; action: "publish" | "unpublish" }
export type BatchCheck =
  | { gone: true } // there is no draft with this id
  | {
      gone: false
      title: string | null
      /** What stops it from being published. Always empty for `unpublish`. */
      issues: Issue[]
      version: number
      live: boolean
      /** There is nothing to do: the draft is live as it is, or an entry to unpublish isn't live. */
      unchanged: boolean
    }

/** Changes to what is live, for many entries in one transaction. */
export interface Batch {
  /** Says what `apply` would do with an entry. `lock` keeps its draft as it is until the transaction ends. */
  check(item: BatchItem, options?: { lock?: boolean }): Promise<BatchCheck>
  /**
   * Publishes the latest drafts and unpublishes, without checking them: call `check` first. Unchanged entries are
   * skipped. Everything is taken down before anything goes up, so entries can swap unique values. Doesn't call
   * `leaveRelease`, because the release itself is what publishes these.
   */
  apply(items: BatchItem[], by: Actor | null): Promise<void>
}

export interface Store {
  /** Returns the matching entries of a collection. `query` is checked against the schema. */
  find(entity: string, query: unknown, options?: ReadOptions): Promise<EntryJson[]>
  /** Counts the matching entries, ignoring `limit` and `offset`. */
  count(entity: string, query: unknown): Promise<number>
  /** Returns a singleton's entry, or null if it has none at the requested stage. */
  getSingleton(name: string, query: unknown, options?: ReadOptions): Promise<EntryJson | null>
  /** Creates a draft and returns it. */
  create(entity: string, input: unknown, options?: WriteOptions): Promise<EntryJson>
  /** Changes the given fields of the draft and returns it. Fails with `stale` if `options.version` isn't the latest. */
  update(entity: string, id: string, input: unknown, options?: WriteOptions): Promise<EntryJson>
  /** Deletes the draft and the published version. */
  delete(entity: string, id: string): Promise<void>
  /** Copies the draft over the published version and returns the published entry. */
  publish(entity: string, id: string, options?: WriteOptions): Promise<EntryJson>
  /** Removes the published version and returns the draft. */
  unpublish(entity: string, id: string, options?: WriteOptions): Promise<EntryJson>
  /** Changes a singleton's draft, creating it the first time. A draft that doesn't exist yet has version 0. */
  updateSingleton(name: string, input: unknown, options?: WriteOptions): Promise<EntryJson>
  /** Runs `work` in one transaction. A unique value that is taken fails it with `conflict`, which names the entry and field. */
  batch<T>(work: (batch: Batch, trx: Kysely<any>) => Promise<T>): Promise<T>
}

export type StoreOptions = {
  /** Hears of everything that changes on the live site, in the same transaction. */
  record?: Recorder
  /**
   * Called when one entry is published, unpublished or deleted on its own, in the same transaction. It comes before the
   * entry is locked, because publishing a release locks in that order too.
   */
  leaveRelease?: (trx: Kysely<any>, entity: ParsedEntity, id: string) => Promise<void>
}

export function createStore(db: Db, schema: ParsedSchema, { record, leaveRelease }: StoreOptions = {}): Store {
  const { kysely } = db

  function entityNamed(name: string, kind?: ParsedEntity["kind"]): ParsedEntity {
    const entity = schema.entities.get(name)
    if (!entity || (kind && entity.kind !== kind))
      throw new ApiError("not_found", `There is no ${kind ?? "collection"} named "${name}"`)
    return entity
  }

  async function write<T>(entity: ParsedEntity, work: (trx: Kysely<any>) => Promise<T>): Promise<T> {
    try {
      return await kysely.transaction().execute(work)
    } catch (error) {
      throw duplicateError(entity, error) ?? error
    }
  }

  /** The condition for a status filter on the draft rows of `alias`. */
  function statusSql(entity: ParsedEntity, alias: string, status: Status) {
    if (status === "unpublished") return sql<boolean>`${sql.ref(`${alias}.publishedAt`)} is null`
    const op = sql.raw(status === "published" ? "=" : "<")
    return sql<boolean>`${publishedVersionSql(entity, alias)} ${op} ${sql.ref(`${alias}.version`)}`
  }

  /** Narrows a select on `entry` to the query's stage, filter and status. */
  function filtered<DB, TB extends keyof DB, O>(
    entity: ParsedEntity,
    query: Query,
    select: SelectQueryBuilder<DB, TB, O>,
  ): SelectQueryBuilder<DB, TB, O> {
    const staged = select
      .where(sql.ref("entry.stage") as any, "=", query.stage)
      .where(whereSql(db.kind, query.stage, query.where, "entry"))
    return query.status ? staged.where(statusSql(entity, "entry", query.status)) : staged
  }

  async function runQuery(entity: ParsedEntity, query: Query, { filesBase = "" }: ReadOptions = {}): Promise<EntryJson[]> {
    let select = filtered(entity, query, kysely.selectFrom(`${entity.name} as entry`).selectAll("entry"))
    if (query.stage === "draft") select = select.select(publishedVersionSql(entity, "entry").as("publishedVersion"))
    const order = query.orderBy.length > 0 ? query.orderBy : [{ column: "createdAt", direction: "desc" } as const]
    // Ending with the id keeps pages stable when other values are equal.
    for (const { column, direction } of [...order, { column: "id", direction: "asc" } as const])
      select = select.orderBy(sql.ref(`entry.${column}`), (by) => by[direction]().nullsLast())
    const rows = await select.limit(query.limit).offset(query.offset).execute()
    const links = await loadLinks(kysely, entity, query.stage, rows.map((row) => row.id))
    const names = query.stage === "draft" ? await namesOf(kysely, rows.map((row) => row.updatedBy)) : undefined
    const entries = rows.map((row) => fromRow(schema, entity, row, links.get(row.id)!, names))
    await applyIncludes({ db, schema, stage: query.stage, filesBase }, entries, query.include)
    return entries
  }

  async function checkedData(
    trx: Kysely<any>,
    entity: ParsedEntity,
    input: unknown,
    known: ReadonlySet<string> = new Set(),
  ) {
    const { data, issues } = validateEntry(schema, entity, input)
    failIfAny(issues)
    failIfAny(await findMissingTargets(trx, schema, entity, data, known))
    return data
  }

  async function load(trx: Kysely<any>, entity: ParsedEntity, id: string, stage: Stage, lock = false) {
    let query = trx.selectFrom(entity.name).selectAll().where("id", "=", id).where("stage", "=", stage)
    // SQLite already allows only one writer at a time.
    if (lock && db.kind === "postgres") query = query.forUpdate()
    const row = await query.executeTakeFirst()
    if (!row) throw new ApiError("not_found", `There is no entry "${id}" in "${entity.name}"`)
    return { row, links: (await loadLinks(trx, entity, stage, [id])).get(id)! }
  }

  async function read(trx: Kysely<any>, entity: ParsedEntity, id: string, stage: Stage): Promise<EntryJson> {
    const { row, links } = await load(trx, entity, id, stage)
    if (stage !== "draft") return fromRow(schema, entity, row, links)
    const published = await publishedVersion(trx, entity, id)
    const names = await namesOf(trx, [row.updatedBy])
    return fromRow(schema, entity, { ...row, publishedVersion: published }, links, names)
  }

  /** Refuses a change that is based on another version than the one in the database. */
  async function checkVersion(trx: Kysely<any>, row: Record<string, any>, version: number | undefined) {
    if (version === undefined || version === Number(row.version)) return
    const updatedBy = (await namesOf(trx, [row.updatedBy])).get(row.updatedBy) ?? null
    const message = `Someone else saved this entry since version ${version}`
    throw new ApiError("stale", message, [], { version: Number(row.version), updatedBy })
  }

  async function updateDraft(
    trx: Kysely<any>,
    entity: ParsedEntity,
    id: string,
    input: unknown,
    options: WriteOptions,
  ): Promise<EntryJson> {
    const { row, links } = await load(trx, entity, id, "draft", true)
    await checkVersion(trx, row, options.version)
    const known = knownTargets(schema, entity, toData(entity, row, links))
    const data = await checkedData(trx, entity, input, known)
    await trx
      .updateTable(entity.name)
      .set((eb) => ({
        ...toColumns(entity, data, db.kind),
        version: eb("version", "+", 1),
        updatedAt: new Date().toISOString(),
        updatedBy: actorValue(options.by),
      }))
      .where("id", "=", id)
      .where("stage", "=", "draft")
      .execute()
    await saveLinks(trx, entity, "draft", id, linksIn(entity, data))
    return read(trx, entity, id, "draft")
  }

  /** Fills empty slugs from their source field and returns the names of the fields it filled. */
  async function fillSlugs(trx: Kysely<any>, entity: ParsedEntity, id: string, data: Record<string, unknown>) {
    const filled: string[] = []
    for (const field of entity.fields.values()) {
      if (field.type !== "slug" || !field.from || data[field.name]) continue
      const isTaken = async (slug: string) => {
        const query = trx.selectFrom(entity.name).select("id").where("stage", "=", "draft").where(field.name, "=", slug)
        return (await query.executeTakeFirst()) !== undefined
      }
      const base = slugify((data[field.from] as string | null | undefined) ?? "") || id.slice(0, 8)
      let slug = base
      for (let n = 2; await isTaken(slug); n++) slug = `${slugify(base.slice(0, 70).toWellFormed())}-${n}`
      data[field.name] = slug
      filled.push(field.name)
    }
    return filled
  }

  /** The slug that is live, or undefined if the entry isn't. */
  async function liveSlug(trx: Kysely<any>, entity: ParsedEntity, id: string): Promise<string | null | undefined> {
    const row = await trx.selectFrom(entity.name).selectAll().where("id", "=", id).where("stage", "=", "published").executeTakeFirst()
    return row && slugOf(entity, row)
  }

  const recordEntry = async (
    trx: Kysely<any>,
    entity: ParsedEntity,
    event: EntryEvent["event"],
    entry: EntryEvent["entry"],
  ) => record?.(trx, { event, kind: entity.kind as EntryEvent["kind"], type: entity.name, entry })

  async function removePublished(trx: Kysely<any>, entity: ParsedEntity, id: string) {
    await trx.deleteFrom(entity.name).where("id", "=", id).where("stage", "=", "published").execute()
    for (const field of [...entity.fields.values()].filter(isManyRelation))
      await trx
        .deleteFrom(joinTable(entity, field))
        .where("source_id", "=", id)
        .where("stage", "=", "published")
        .execute()
  }

  const setPublishedAt = (
    trx: Kysely<any>,
    entity: ParsedEntity,
    id: string,
    publishedAt: string | null,
    updatedBy: string | null,
  ) =>
    trx
      .updateTable(entity.name)
      .set({ publishedAt, updatedBy })
      .where("id", "=", id)
      .where("stage", "=", "draft")
      .execute()

  type Loaded = Awaited<ReturnType<typeof load>>

  /** Writes a draft over the published version, which has to be gone already. `previousSlug` is what was live, if anything. */
  async function publishRow(
    trx: Kysely<any>,
    entity: ParsedEntity,
    { row, links }: Loaded,
    previousSlug: string | null | undefined,
    updatedBy: string | null,
  ) {
    const { id } = row as { id: string }
    const publishedAt = row.publishedAt ?? new Date().toISOString()
    await trx.insertInto(entity.name).values({ ...row, stage: "published", publishedAt, updatedBy }).execute()
    await saveLinks(trx, entity, "published", id, links)
    await setPublishedAt(trx, entity, id, publishedAt, updatedBy)
    const slug = slugOf(entity, row)
    await recordEntry(trx, entity, previousSlug === undefined ? "entry.published" : "entry.updated", {
      id,
      slug,
      ...(previousSlug && previousSlug !== slug && { previousSlug }),
    })
  }

  /** Marks an entry as not live, once its published version is gone. */
  async function unpublishRow(
    trx: Kysely<any>,
    entity: ParsedEntity,
    id: string,
    slug: string | null | undefined,
    updatedBy: string | null,
  ) {
    await setPublishedAt(trx, entity, id, null, updatedBy)
    if (slug !== undefined) await recordEntry(trx, entity, "entry.unpublished", { id, slug })
  }

  async function publishedVersion(trx: Kysely<any>, entity: ParsedEntity, id: string): Promise<number | null> {
    const row = await trx.selectFrom(entity.name).select("version").where("id", "=", id).where("stage", "=", "published").executeTakeFirst()
    return row ? Number(row.version) : null
  }

  const batchOn = (trx: Kysely<any>): Batch => ({
    async check({ entity, id, action }, { lock = false } = {}) {
      const loaded = await load(trx, entity, id, "draft", lock).catch((error: unknown) => {
        if (error instanceof ApiError && error.code === "not_found") return null
        throw error
      })
      if (!loaded) return { gone: true }
      const { row, links } = loaded
      const version = Number(row.version)
      const published = await publishedVersion(trx, entity, id)
      return {
        gone: false,
        title: entryTitle(entity, row),
        issues: action === "publish" ? missingRequired(schema, entity, toData(entity, row, links)) : [],
        version,
        live: published !== null,
        unchanged: action === "publish" ? published === version : published === null,
      }
    },

    async apply(items, by) {
      const updatedBy = actorValue(by)
      const changes = []
      for (const { entity, id, action } of items) {
        const loaded = await load(trx, entity, id, "draft", true)
        const published = await publishedVersion(trx, entity, id)
        if (action === "publish" ? published === Number(loaded.row.version) : published === null) continue
        changes.push({ entity, id, action, loaded, slug: await liveSlug(trx, entity, id) })
      }
      for (const { entity, id } of changes) await removePublished(trx, entity, id)
      for (const { entity, id, action, loaded, slug } of changes) {
        if (action === "unpublish") {
          await unpublishRow(trx, entity, id, slug, updatedBy)
          continue
        }
        try {
          await publishRow(trx, entity, loaded, slug, updatedBy)
        } catch (error) {
          throw duplicateError(entity, error, { type: entity.name, id }) ?? error
        }
      }
    },
  })

  return {
    async find(name, raw, options) {
      const entity = entityNamed(name, "collection")
      return runQuery(entity, parseQuery(schema, entity, raw), options)
    },

    async count(name, raw) {
      const entity = entityNamed(name, "collection")
      const query = parseQuery(schema, entity, raw)
      const row = await filtered(
        entity,
        query,
        kysely.selectFrom(`${entity.name} as entry`).select((eb) => eb.fn.countAll().as("count")),
      ).executeTakeFirstOrThrow()
      return Number(row.count) // Postgres returns large numbers as text
    },

    async getSingleton(name, raw, options) {
      const entity = entityNamed(name, "singleton")
      const [entry] = await runQuery(entity, parseQuery(schema, entity, raw), options)
      return entry ?? null
    },

    async create(name, input, options = {}) {
      const entity = entityNamed(name, "collection")
      for (let attempt = 1; ; attempt++) {
        let filled: string[] = []
        try {
          return await write(entity, async (trx) => {
            const data = await checkedData(trx, entity, input)
            const id = crypto.randomUUID()
            const now = new Date().toISOString()
            filled = await fillSlugs(trx, entity, id, data)
            const columns = toColumns(entity, data, db.kind)
            await trx
              .insertInto(entity.name)
              .values({ ...columns, id, stage: "draft", version: 1, createdAt: now, updatedAt: now, updatedBy: actorValue(options.by) })
              .execute()
            await saveLinks(trx, entity, "draft", id, linksIn(entity, data))
            return read(trx, entity, id, "draft")
          })
        } catch (error) {
          // Someone else took the slug we generated in the meantime, so pick the next one.
          const lostRace =
            error instanceof ApiError && error.code === "conflict" && filled.includes(error.issues[0]!.path)
          if (!lostRace || attempt === SLUG_ATTEMPTS) throw error
        }
      }
    },

    async update(name, id, input, options = {}) {
      const entity = entityNamed(name, "collection")
      return write(entity, (trx) => updateDraft(trx, entity, id, input, options))
    },

    async delete(name, id) {
      const entity = entityNamed(name, "collection")
      await write(entity, async (trx) => {
        await leaveRelease?.(trx, entity, id)
        await load(trx, entity, id, "draft", true)
        const slug = await liveSlug(trx, entity, id)
        for (const field of [...entity.fields.values()].filter(isManyRelation))
          await trx.deleteFrom(joinTable(entity, field)).where("source_id", "=", id).execute()
        await trx.deleteFrom(entity.name).where("id", "=", id).execute()
        if (slug !== undefined) await recordEntry(trx, entity, "entry.deleted", { id, slug })
      })
    },

    async publish(name, id, options = {}) {
      const entity = entityNamed(name)
      return write(entity, async (trx) => {
        await leaveRelease?.(trx, entity, id)
        const loaded = await load(trx, entity, id, "draft", true)
        await checkVersion(trx, loaded.row, options.version)
        failIfAny(missingRequired(schema, entity, toData(entity, loaded.row, loaded.links)))
        const previousSlug = await liveSlug(trx, entity, id)
        await removePublished(trx, entity, id)
        await publishRow(trx, entity, loaded, previousSlug, actorValue(options.by))
        return read(trx, entity, id, "published")
      })
    },

    async unpublish(name, id, options = {}) {
      const entity = entityNamed(name)
      return write(entity, async (trx) => {
        await leaveRelease?.(trx, entity, id)
        await load(trx, entity, id, "draft", true)
        const slug = await liveSlug(trx, entity, id)
        await removePublished(trx, entity, id)
        await unpublishRow(trx, entity, id, slug, actorValue(options.by))
        return read(trx, entity, id, "draft")
      })
    },

    async updateSingleton(name, input, options = {}) {
      const entity = entityNamed(name, "singleton")
      return write(entity, async (trx) => {
        const now = new Date().toISOString()
        await trx
          .insertInto(entity.name)
          .values({ id: SINGLETON_ID, stage: "draft", version: 0, createdAt: now, updatedAt: now })
          .onConflict((conflict) => conflict.columns(["id", "stage"]).doNothing())
          .execute()
        return updateDraft(trx, entity, SINGLETON_ID, input, options)
      })
    },

    batch: (work) => kysely.transaction().execute((trx) => work(batchOn(trx), trx)),
  }
}

/** The value of the first slug field. */
function slugOf(entity: ParsedEntity, row: Record<string, any>): string | null {
  const field = [...entity.fields.values()].find(({ type }) => type === "slug")
  return (field && row[field.name]) ?? null
}

function failIfAny(issues: Issue[]): void {
  if (issues.length === 0) return
  throw new ApiError("invalid", issues.map((issue) => `"${issue.path}" ${issue.message}`).join("; "), issues)
}

function linksIn(entity: ParsedEntity, data: Record<string, unknown>): Map<string, string[]> {
  const links = new Map<string, string[]>()
  for (const [name, value] of Object.entries(data))
    if (isManyRelation(entity.fields.get(name)!)) links.set(name, value as string[])
  return links
}

/** What to tell someone about a "must be unique" database error, or undefined for any other error. */
function duplicateError(entity: ParsedEntity, error: unknown, extra?: { type: string; id: string }): ApiError | undefined {
  const path = duplicateField(entity, error)
  if (path === undefined) return undefined
  const message = "is already used by another entry"
  return new ApiError("conflict", `"${path}" ${message}`, [{ path, message }], extra)
}

/** The field a "must be unique" database error is about, or undefined for any other error. */
function duplicateField(entity: ParsedEntity, error: unknown): string | undefined {
  if (!(error instanceof Error)) return undefined
  const { code, errcode, constraint } = error as Error & { code?: string; errcode?: number; constraint?: string }
  for (const field of entity.fields.values()) {
    if (code === "23505" && constraint === uniqueIndex(entity, field)) return field.name
    if (errcode === 2067 && error.message.endsWith(`, ${entity.name}.${field.name}`)) return field.name
  }
  return undefined
}
