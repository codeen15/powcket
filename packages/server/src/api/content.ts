import type { ParsedEntity, ParsedSchema } from "@powcket/schema/validate"
import type { Context } from "hono"
import { SINGLETON_ID, type Store, type WriteOptions } from "../content/store.ts"
import { ApiError } from "../errors.ts"
import { bodyOf, idOf, parseJson, requirePermission, type AddRoute, type Env } from "./access.ts"

/** `baseOf` gives what goes in front of the addresses of files in an answer. */
export function addContentRoutes(route: AddRoute, store: Store, schema: ParsedSchema, baseOf: (c: Context<Env>) => string | Promise<string>): void {
  const named = (c: Context<Env>, kind: ParsedEntity["kind"]): string => {
    const name = c.req.param("name")!
    if (schema.entities.get(name)?.kind !== kind) throw new ApiError("not_found", `There is no ${kind} named "${name}"`)
    return name
  }
  const collection = (c: Context<Env>) => named(c, "collection")
  const singleton = (c: Context<Env>) => named(c, "singleton")
  const entryId = (c: Context<Env>) => idOf(c, "entry")
  const actor = (c: Context<Env>): WriteOptions["by"] => {
    const { kind, id } = c.get("access")
    return { kind, id }
  }
  /** The values in a body, and the options for a change: who made it, and the version it is based on. */
  const changeOf = async (c: Context<Env>) => {
    const { values, version } = splitVersion(await bodyOf(c))
    return { values, options: { by: actor(c), ...(version === undefined ? {} : { version }) } }
  }
  /** Publishing needs no body, but may have one with the version to check. */
  const publishOptions = async (c: Context<Env>): Promise<WriteOptions> => {
    const text = await c.req.text()
    const { values, version } = splitVersion(text.trim() === "" ? {} : parseJson(text))
    if (typeof values !== "object" || values === null || Object.keys(values).length > 0)
      throw invalid("body", "can only contain a version")
    return { by: actor(c), ...(version === undefined ? {} : { version }) }
  }

  /** Answers a read. Drafts need their own permission, and only published content may be cached. */
  const read = async (c: Context<Env>, query: unknown, work: (query: unknown) => Promise<unknown>) => {
    const isPublished = !asksForDrafts(query)
    if (!isPublished) requirePermission(c, "drafts")
    const data = await work(query)
    if (isPublished) {
      c.header("Cache-Control", undefined)
      c.header("Vary", "Authorization, Cookie")
    }
    return c.json({ data })
  }
  // Only an include can bring in the address of a file.
  const readOptions = async (c: Context<Env>, query: unknown) =>
    (query as { include?: unknown } | null)?.include === undefined ? {} : { filesBase: await baseOf(c) }
  const find = async (c: Context<Env>, query: unknown) => store.find(collection(c), query, await readOptions(c, query))
  const inAddress = (c: Context<Env>) => parseJson(c.req.query("q") ?? "{}")

  route("GET", "/api/content/:name", "read", (c) => read(c, inAddress(c), (query) => find(c, query)))
  route("GET", "/api/content/:name/count", "read", (c) =>
    read(c, inAddress(c), (query) => store.count(collection(c), query)),
  )
  // The same reads for queries too long for an address.
  route("POST", "/api/content/:name/query", "read", async (c) =>
    read(c, await bodyOf(c), (query) => find(c, query)),
  )
  route("POST", "/api/content/:name/query/count", "read", async (c) =>
    read(c, await bodyOf(c), (query) => store.count(collection(c), query)),
  )
  route("POST", "/api/content/:name", "write", async (c) =>
    c.json({ data: await store.create(collection(c), await bodyOf(c), { by: actor(c) }) }, 201),
  )
  route("PATCH", "/api/content/:name/:id", "write", async (c) => {
    const { values, options } = await changeOf(c)
    return c.json({ data: await store.update(collection(c), entryId(c), values, options) })
  })
  route("DELETE", "/api/content/:name/:id", "write", async (c) => {
    await store.delete(collection(c), entryId(c))
    return c.json({ data: null })
  })
  route("POST", "/api/content/:name/:id/publish", "write", async (c) =>
    c.json({ data: await store.publish(collection(c), entryId(c), await publishOptions(c)) }),
  )
  route("POST", "/api/content/:name/:id/unpublish", "write", async (c) =>
    c.json({ data: await store.unpublish(collection(c), entryId(c), { by: actor(c) }) }),
  )

  route("GET", "/api/singletons/:name", "read", (c) =>
    read(c, inAddress(c), async (query) => store.getSingleton(singleton(c), query, await readOptions(c, query))),
  )
  route("PATCH", "/api/singletons/:name", "write", async (c) => {
    const { values, options } = await changeOf(c)
    return c.json({ data: await store.updateSingleton(singleton(c), values, options) })
  })
  route("POST", "/api/singletons/:name/publish", "write", async (c) =>
    c.json({ data: await store.publish(singleton(c), SINGLETON_ID, await publishOptions(c)) }),
  )
  route("POST", "/api/singletons/:name/unpublish", "write", async (c) =>
    c.json({ data: await store.unpublish(singleton(c), SINGLETON_ID, { by: actor(c) }) }),
  )
}

/** True unless a query is sure to be about published content. */
function asksForDrafts(query: unknown): boolean {
  const stage = (query as { stage?: unknown } | null)?.stage
  return stage !== undefined && stage !== "published"
}

function invalid(path: string, message: string): ApiError {
  return new ApiError("invalid", `"${path}" ${message}`, [{ path, message }])
}

/**
 * Takes `version` out of a body. It is never a field, because the name is reserved. Anything that isn't an object
 * is left for the store to refuse.
 */
function splitVersion(body: unknown): { values: unknown; version?: number } {
  if (typeof body !== "object" || body === null || Array.isArray(body) || !("version" in body)) return { values: body }
  const { version, ...values } = body as Record<string, unknown>
  if (typeof version !== "number" || !Number.isInteger(version) || version < 0)
    throw invalid("version", "must be a whole number, 0 or more")
  return { values, version }
}
