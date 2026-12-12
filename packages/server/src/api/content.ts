import type { ParsedEntity, ParsedSchema } from "@powcket/schema/validate"
import type { Context } from "hono"
import { SINGLETON_ID, type Store } from "../content/store.ts"
import { ApiError } from "../errors.ts"
import { bodyOf, idOf, parseJson, requirePermission, type AddRoute, type Env } from "./access.ts"

export function addContentRoutes(route: AddRoute, store: Store, schema: ParsedSchema): void {
  const named = (c: Context<Env>, kind: ParsedEntity["kind"]): string => {
    const name = c.req.param("name")!
    if (schema.entities.get(name)?.kind !== kind) throw new ApiError("not_found", `There is no ${kind} named "${name}"`)
    return name
  }
  const collection = (c: Context<Env>) => named(c, "collection")
  const singleton = (c: Context<Env>) => named(c, "singleton")
  const entryId = (c: Context<Env>) => idOf(c, "entry")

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
  const inAddress = (c: Context<Env>) => parseJson(c.req.query("q") ?? "{}")

  route("GET", "/api/content/:name", "read", (c) => read(c, inAddress(c), (query) => store.find(collection(c), query)))
  route("GET", "/api/content/:name/count", "read", (c) =>
    read(c, inAddress(c), (query) => store.count(collection(c), query)),
  )
  // The same reads for queries too long for an address.
  route("POST", "/api/content/:name/query", "read", async (c) =>
    read(c, await bodyOf(c), (query) => store.find(collection(c), query)),
  )
  route("POST", "/api/content/:name/query/count", "read", async (c) =>
    read(c, await bodyOf(c), (query) => store.count(collection(c), query)),
  )
  route("POST", "/api/content/:name", "write", async (c) =>
    c.json({ data: await store.create(collection(c), await bodyOf(c)) }, 201),
  )
  route("PATCH", "/api/content/:name/:id", "write", async (c) =>
    c.json({ data: await store.update(collection(c), entryId(c), await bodyOf(c)) }),
  )
  route("DELETE", "/api/content/:name/:id", "write", async (c) => {
    await store.delete(collection(c), entryId(c))
    return c.json({ data: null })
  })
  route("POST", "/api/content/:name/:id/publish", "write", async (c) =>
    c.json({ data: await store.publish(collection(c), entryId(c)) }),
  )
  route("POST", "/api/content/:name/:id/unpublish", "write", async (c) =>
    c.json({ data: await store.unpublish(collection(c), entryId(c)) }),
  )

  route("GET", "/api/singletons/:name", "read", (c) =>
    read(c, inAddress(c), (query) => store.getSingleton(singleton(c), query)),
  )
  route("PATCH", "/api/singletons/:name", "write", async (c) =>
    c.json({ data: await store.updateSingleton(singleton(c), await bodyOf(c)) }),
  )
  route("POST", "/api/singletons/:name/publish", "write", async (c) =>
    c.json({ data: await store.publish(singleton(c), SINGLETON_ID) }),
  )
  route("POST", "/api/singletons/:name/unpublish", "write", async (c) =>
    c.json({ data: await store.unpublish(singleton(c), SINGLETON_ID) }),
  )
}

/** True unless a query is sure to be about published content. */
function asksForDrafts(query: unknown): boolean {
  const stage = (query as { stage?: unknown } | null)?.stage
  return stage !== undefined && stage !== "published"
}
